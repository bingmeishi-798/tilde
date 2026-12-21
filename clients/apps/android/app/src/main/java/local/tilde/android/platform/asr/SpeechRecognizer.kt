package local.tilde.android.platform.asr

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import local.tilde.android.auth.AuthGraph
import local.tilde.android.core.CoreError
import org.json.JSONObject

/** One dictation turn. Start, stop, cancel and callbacks use the main thread. */
class SpeechRecognizer private constructor(
    private val openStream: suspend () -> AsrStream?,
    private val isCurrent: () -> Boolean,
    private val finalTimeoutMs: Long,
) {
    constructor(credentialProvider: AsrCredentialProvider, finalTimeoutMs: Long = 2_500L) : this(
        openStream = { credentialProvider.credentials()?.let { DoubaoAsrClient(it) } },
        isCurrent = { true },
        finalTimeoutMs = finalTimeoutMs,
    )

    interface Callbacks {
        fun onTranscript(text: String)
        fun onFinal(text: String)
        fun onError(error: AsrError)
        /** Bar heights 0..1, one array per captured frame (about every 100 ms). */
        fun onSpectrum(bars: FloatArray) {}
    }

    private val main = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val recorder = AudioRecorder()
    private val lock = Any()
    private val beforeTicket = ArrayDeque<ByteArray>()
    private var beforeTicketBytes = 0
    private var totalBytes = 0
    private var client: AsrStream? = null
    private var callbacks: Callbacks? = null
    private var latest = ""
    private var invalidated = false
    @Volatile private var started = false
    @Volatile private var ended = false
    @Volatile private var stopRequested = false

    /** Starts using the phone's microphone. The caller must hold RECORD_AUDIO. */
    fun start(callbacks: Callbacks) {
        begin(callbacks)
        if (!isCurrent()) return fail(AsrError.UNAUTHORIZED)
        val spectrum = VoiceSpectrum()
        val recording = recorder.start(onFailure = {
            main.post { if (!stopRequested) fail(AsrError.MICROPHONE) }
        }) { bytes, count ->
            sendAudio(bytes, count)
            val bars = spectrum.analyze(bytes, count, SystemClock.uptimeMillis() / 1000.0)
            main.post { if (!ended && !stopRequested) this.callbacks?.onSpectrum(bars) }
        }
        if (recording) connect() else fail(AsrError.MICROPHONE)
    }

    /** In this mode [sendAudio] supplies the microphone frames. The caller owns its recorder. */
    fun startWithExternalAudio(callbacks: Callbacks) {
        begin(callbacks)
        if (isCurrent()) connect() else fail(AsrError.UNAUTHORIZED)
    }

    private fun begin(callbacks: Callbacks) {
        check(!started && !ended) { "SpeechRecognizer is single-use" }
        this.callbacks = callbacks
        started = true
    }

    /** Accepts 16 kHz mono PCM16LE from a capture thread. A buffer can be reused after this returns. */
    fun sendAudio(pcm: ByteArray, length: Int = pcm.size) {
        if (length !in 2..MAX_FRAME_BYTES || length > pcm.size || length % 2 != 0) return
        synchronized(lock) {
            if (!started || ended || stopRequested || invalidated || totalBytes == MAX_PCM_BYTES) return
            if (!isCurrent()) {
                invalidated = true
                main.post { fail(AsrError.UNAUTHORIZED) }
                return
            }
            val count = minOf(length, MAX_PCM_BYTES - totalBytes)
            totalBytes += count
            val active = client
            if (active != null) {
                active.sendAudio(pcm, count)
            } else if (beforeTicketBytes + count <= MAX_BEFORE_TICKET_BYTES) {
                beforeTicket.addLast(pcm.copyOf(count))
                beforeTicketBytes += count
            }
            if (totalBytes == MAX_PCM_BYTES) main.post(::stop)
        }
    }

    private fun connect() = scope.launch {
        try {
            val active = withTimeout(TICKET_TIMEOUT_MS) { openStream() }
            if (ended) return@launch
            if (!isCurrent()) return@launch fail(AsrError.UNAUTHORIZED)
            if (active == null) return@launch fail(AsrError.NOT_CONFIGURED)
            synchronized(lock) {
                client = active
                active.start(events)
                for (frame in beforeTicket) active.sendAudio(frame, frame.size)
                beforeTicket.clear()
                if (stopRequested) active.finish()
            }
        } catch (_: TimeoutCancellationException) {
            fail(AsrError.NETWORK)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            fail(asrError(error))
        }
    }

    private val events = object : AsrStream.Listener {
        override fun onPartial(text: String) {
            main.post {
                if (ended) return@post
                if (!isCurrent()) return@post fail(AsrError.UNAUTHORIZED)
                latest = text
                callbacks?.onTranscript(text)
            }
        }

        override fun onFinal(text: String) {
            main.post { finish(text.ifEmpty { latest }) }
        }

        override fun onError(error: AsrError) {
            main.post { fail(error) }
        }
    }

    /** Stops audio and waits for the server's final result. */
    fun stop() {
        synchronized(lock) {
            if (!started || ended || stopRequested) return
            stopRequested = true
        }
        recorder.stop()
        if (!isCurrent()) return fail(AsrError.UNAUTHORIZED)
        synchronized(lock) { client?.finish() }
        main.postDelayed({ finish(latest) }, finalTimeoutMs)
    }

    /** Drops the turn and suppresses subsequent callbacks. */
    fun cancel() {
        teardown()
    }

    private fun finish(text: String) {
        if (ended) return
        if (!isCurrent()) return fail(AsrError.UNAUTHORIZED)
        teardown()?.onFinal(text)
    }

    private fun fail(error: AsrError) {
        teardown()?.onError(error)
    }

    private fun teardown(): Callbacks? {
        synchronized(lock) {
            if (ended) return null
            ended = true
            client?.cancel()
            client = null
            beforeTicket.clear()
        }
        main.removeCallbacksAndMessages(null)
        scope.cancel()
        recorder.stop()
        return callbacks.also { callbacks = null }
    }

    companion object {
        private const val TICKET_TIMEOUT_MS = 5_000L
        private const val FINAL_TIMEOUT_MS = 16_000L
        private const val MAX_FRAME_BYTES = 16 * 1024
        private const val MAX_BEFORE_TICKET_BYTES = AudioRecorder.FRAME_BYTES * 50
        private const val MAX_PCM_BYTES = AudioRecorder.SAMPLE_RATE * 2 * 180

        /** Uses the app's current signed-in core session and, when supplied, the originating chat target. */
        fun forSession(context: Context, isTargetCurrent: () -> Boolean = { true }): SpeechRecognizer? {
            val auth = AuthGraph.get(context)
            val lease = auth.productSessionLease() ?: return null
            val core = AuthGraph.core(context) ?: return null
            val current = { auth.productSessionLease() == lease && isTargetCurrent() }
            return SpeechRecognizer(
                openStream = {
                    val answer = core.call("quickChat.dictationTicket") as? JSONObject
                    answer?.let { TildeDictationClient(it.getString("url"), it.getString("ticket"), isCurrent = current) }
                },
                isCurrent = current,
                finalTimeoutMs = FINAL_TIMEOUT_MS,
            )
        }

        private fun asrError(error: Exception): AsrError = when ((error as? CoreError)?.status) {
            401, 403 -> AsrError.UNAUTHORIZED
            503 -> AsrError.NOT_CONFIGURED
            else -> if (error is CoreError && (error.code == "network" || error.code == "timeout")) {
                AsrError.NETWORK
            } else AsrError.SERVER
        }
    }
}
