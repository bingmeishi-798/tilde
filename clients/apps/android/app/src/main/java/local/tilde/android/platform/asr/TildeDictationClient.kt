package local.tilde.android.platform.asr

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString.Companion.toByteString
import org.json.JSONException
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** The Tilde live dictation socket, opened with one ticket from the signed-in client core. */
internal class TildeDictationClient(
    url: String,
    ticket: String,
    private val sockets: WebSocket.Factory = HTTP_CLIENT,
    private val isCurrent: () -> Boolean = { true },
) : AsrStream {
    private val request = Request.Builder().url(url).build().let {
        it.newBuilder().url(it.url.newBuilder().addQueryParameter("ticket", ticket).build()).build()
    }
    private val lock = Any()
    private val outbound = AsrSendQueue(maxPendingAudioBytes = AudioRecorder.FRAME_BYTES * 120)
    private val segments = sortedMapOf<Int, String>()
    private var socket: WebSocket? = null
    private var listener: AsrStream.Listener? = null
    private var started = false
    private var closed = false

    override fun start(listener: AsrStream.Listener) {
        synchronized(lock) {
            check(!started && !closed)
            started = true
            this.listener = listener
            val opened = sockets.newWebSocket(request, events)
            if (closed) opened.cancel() else socket = opened
        }
    }

    override fun sendAudio(pcm: ByteArray, length: Int) = send { outbound.audio(pcm, length) }

    override fun finish() = send { outbound.finish() }

    override fun cancel() {
        val active = synchronized(lock) { socket.also { terminate() } }
        active?.cancel()
    }

    private inline fun send(frames: () -> List<AsrOutbound>) {
        val failed = synchronized(lock) {
            socket?.takeUnless { active -> frames().all { transmit(active, it) } }
        }
        if (failed != null) fail(failed, AsrError.NETWORK)
    }

    private val events = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            val error = synchronized(lock) {
                when {
                    closed -> null
                    !isCurrent() -> AsrError.UNAUTHORIZED
                    !outbound.opened().all { transmit(webSocket, it) } -> AsrError.NETWORK
                    else -> null
                }
            }
            if (error != null) fail(webSocket, error)
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            val message = try { JSONObject(text) } catch (_: JSONException) { return }
            when (message.optString("type")) {
                "partial", "final" -> {
                    val index = message.optInt("segment", -1)
                    val words = message.opt("text") as? String ?: return
                    if (index < 0) return
                    val update = synchronized(lock) {
                        val target = listener ?: return
                        segments[index] = words
                        target to transcript()
                    }
                    update.first.onPartial(update.second)
                }
                "done" -> {
                    val result = synchronized(lock) {
                        val words = transcript()
                        terminate()?.let { it to words }
                    }
                    webSocket.close(1000, null)
                    result?.first?.onFinal(result.second)
                }
            }
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = fail(webSocket, AsrError.NETWORK)

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            val error = when (response?.code) {
                401, 403 -> AsrError.UNAUTHORIZED
                503 -> AsrError.NOT_CONFIGURED
                else -> AsrError.NETWORK
            }
            response?.body?.close()
            fail(webSocket, error)
        }
    }

    private fun transcript(): String = buildString {
        for (segment in segments.values) {
            val words = segment.trim()
            if (words.isEmpty()) continue
            if (isNotEmpty() && needsSpace(Character.codePointBefore(this, length), words.codePointAt(0))) append(' ')
            append(words)
        }
    }

    private fun fail(webSocket: WebSocket, error: AsrError) {
        val target = synchronized(lock) { terminate() } ?: return
        webSocket.cancel()
        target.onError(error)
    }

    private fun terminate(): AsrStream.Listener? {
        closed = true
        socket = null
        outbound.cancel()
        segments.clear()
        return listener.also { listener = null }
    }

    private companion object {
        const val END = """{"type":"end"}"""
        val LATIN_PUNCTUATION = ".,!?;:".map(Char::code)
        val HTTP_CLIENT = OkHttpClient.Builder()
            .followRedirects(false)
            .followSslRedirects(false)
            .callTimeout(5, TimeUnit.SECONDS)
            .pingInterval(10, TimeUnit.SECONDS)
            .build()

        fun transmit(socket: WebSocket, frame: AsrOutbound): Boolean = when (frame.kind) {
            AsrOutbound.Kind.CONFIGURATION -> true
            AsrOutbound.Kind.AUDIO -> socket.send(frame.payload.toByteString())
            AsrOutbound.Kind.FINAL -> socket.send(END)
        }

        fun needsSpace(left: Int, right: Int): Boolean =
            (Character.isLetterOrDigit(left) || left in LATIN_PUNCTUATION) &&
                Character.isLetterOrDigit(right) && !(isCjk(left) && isCjk(right))

        fun isCjk(code: Int): Boolean = when (Character.UnicodeScript.of(code)) {
            Character.UnicodeScript.HAN, Character.UnicodeScript.HIRAGANA,
            Character.UnicodeScript.KATAKANA, Character.UnicodeScript.HANGUL -> true
            else -> false
        }
    }
}
