package local.tilde.android.pet

import android.content.Context
import android.os.SystemClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import local.tilde.android.R
import local.tilde.android.conversation.ChatRole
import local.tilde.android.conversation.ChatView
import local.tilde.android.conversation.ConversationState
import local.tilde.android.conversation.MessagePart
import local.tilde.android.conversation.PendingStatus
import local.tilde.android.conversation.TimelineEntry
import local.tilde.android.core.SessionLease
import local.tilde.android.platform.asr.AsrError
import local.tilde.android.platform.asr.AudioRecorder
import local.tilde.android.platform.asr.SpeechRecognizer
import local.tilde.android.platform.logging.AppLog
import java.util.UUID

/** One wake listener and one voice turn at a time, for the signed-in workspace owned by the service. */
internal class PetVoice(
    private val context: Context,
    private val work: CoroutineScope,
    private val chat: ChatView,
    private val session: SessionLease,
    private val current: () -> Boolean,
    private val pose: (PetPose) -> Unit,
    private val notice: (Int) -> Unit,
    private val cannotListen: () -> Unit,
) : AutoCloseable {
    @Volatile private var armed = true
    @Volatile private var closed = false
    private var idleAt = 0L
    private val turn = PetSpeechTurn()
    private var preRoll: ByteArray? = null
    private var recognizer: SpeechRecognizer? = null
    private var finishing = false
    private var playback: PetSpeechOutput? = null
    private var reply: Job? = null

    private val capture = work.launch(Dispatchers.Default) {
        try {
            captureAudio()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            captureFailed(error)
        } catch (error: LinkageError) {
            captureFailed(error)
        }
    }

    private suspend fun captureAudio() {
        val frames = Channel<ByteArray>(8, onBufferOverflow = BufferOverflow.DROP_OLDEST)
        val recorder = AudioRecorder(voiceCommunication = true)
        PetWakeDetector(context.assets).use { detector ->
            try {
                check(recorder.start(onFailure = { frames.close(IllegalStateException("Microphone stopped")) }) { bytes, count ->
                    if (count >= 2) frames.trySend(bytes.copyOf(count and -2))
                }) { "Could not start the microphone" }
                var spotting = false
                for (frame in frames) {
                    if (closed || !current()) {
                        withContext(Dispatchers.Main.immediate) { if (!closed) cannotListen() }
                        break
                    }
                    if (armed) {
                        if (!spotting) detector.reset()
                        spotting = true
                        if (detector.heard(frame)) withContext(Dispatchers.Main.immediate) { wake() }
                    } else {
                        spotting = false
                        withContext(Dispatchers.Main.immediate) { receive(frame) }
                    }
                }
            } finally {
                frames.cancel()
                recorder.stop()
            }
        }
    }

    private suspend fun captureFailed(error: Throwable) {
        AppLog.warn("PetVoice", error, "Offline wake listener stopped")
        withContext(Dispatchers.Main.immediate) {
            if (closed) return@withContext
            notice(R.string.pet_microphone_unavailable)
            cannotListen()
        }
    }

    private fun wake() {
        if (closed || !armed || !current()) return
        armed = false
        turn.reset()
        idleAt = SystemClock.elapsedRealtime()
        pose(PetPose.LISTENING)
    }

    private fun receive(frame: ByteArray) {
        if (closed || armed || !current()) return
        val now = SystemClock.elapsedRealtime()
        val isSpeaking = playback?.speaking == true
        val occupied = recognizer != null || reply?.isActive == true || isSpeaking
        if (occupied) idleAt = now
        if (!occupied && now - idleAt >= IDLE_MILLIS) {
            endConversation()
            return
        }
        if (finishing) return
        val loud = frame.isPetSpeech()
        val action = turn.frame(now, loud)
        if (action == PetSpeechTurn.Action.START) startSpeech()
        recognizer?.sendAudio(frame)
        preRoll = frame.takeIf { loud && recognizer == null }
        if (action == PetSpeechTurn.Action.FINISH) {
            recognizer?.let {
                finishing = true
                it.stop()
            }
        }
        pose(when {
            playback?.speaking == true -> PetPose.SPEAKING
            reply?.isActive == true -> PetPose.THINKING
            else -> PetPose.LISTENING
        })
    }

    private fun startSpeech() {
        reply?.cancel()
        reply = null
        playback?.interrupt()
        val active = SpeechRecognizer.forSession(context, isTargetCurrent = current)
        if (active == null) {
            notice(R.string.pet_voice_unavailable)
            endConversation()
            return
        }
        recognizer = active
        active.startWithExternalAudio(object : SpeechRecognizer.Callbacks {
            override fun onTranscript(text: String) = Unit

            override fun onFinal(text: String) {
                if (recognizer !== active) return
                recognizer = null
                finishing = false
                turn.reset()
                if (current() && text.isNotBlank()) send(text.trim())
            }

            override fun onError(error: AsrError) {
                if (recognizer !== active) return
                notice(R.string.pet_voice_unavailable)
                endConversation()
            }
        })
        preRoll?.let { active.sendAudio(it) }
    }

    private fun send(text: String) {
        reply = work.launch {
            val requestId = UUID.randomUUID().toString()
            val admitted = withTimeoutOrNull(REPLY_MILLIS) {
                if (chat.send(text, clientRequestId = requestId, consumeDraft = false, session = session,
                        canSend = { !closed && current() }) == null) {
                    return@withTimeoutOrNull false
                }
                val spoken = PetReplySpeech()
                val end = chat.state.first { state ->
                    if (!current()) return@first true
                    val fragment = state.replyForPet(requestId)
                    if (fragment != null) {
                        val sentences = spoken.append(fragment.text, fragment.finished)
                        if (sentences.isNotEmpty()) speechOutput().speak(sentences)
                    }
                    fragment?.finished == true || state.timeline.any { entry ->
                        entry is TimelineEntry.Pending && entry.pending.clientRequestId == requestId &&
                            entry.pending.status == PendingStatus.FAILED
                    }
                }
                end.replyForPet(requestId)?.finished == true
            }
            if (admitted != true && current()) notice(R.string.pet_reply_unavailable)
        }
    }

    private fun speechOutput(): PetSpeechOutput = playback ?: PetSpeechOutput(context) {
        notice(R.string.pet_speech_unavailable)
    }.also { playback = it }

    private fun endConversation() {
        armed = true
        recognizer?.cancel()
        recognizer = null
        finishing = false
        reply?.cancel()
        reply = null
        playback?.close()
        playback = null
        preRoll = null
        turn.reset()
        pose(PetPose.IDLE)
    }

    override fun close() {
        closed = true
        capture.cancel()
        endConversation()
    }

    private companion object {
        const val IDLE_MILLIS = 20_000L
        const val REPLY_MILLIS = 120_000L
    }
}

private data class PetReplyFragment(val text: String, val finished: Boolean)

private fun ConversationState.replyForPet(requestId: String): PetReplyFragment? {
    val messages = timeline.filterIsInstance<TimelineEntry.Message>().map { it.message }
    val question = messages.indexOfLast { it.role == ChatRole.USER && it.clientRequestId == requestId }
    if (question < 0) return null
    val id = messages[question].messageId
    val following = messages.subList(question + 1, messages.size)
    val explicit = following.filter { it.replyToMessageId == id }
    val draft = timeline.filterIsInstance<TimelineEntry.Draft>().lastOrNull { id in it.draft.sourceMessageIds }?.draft
    if (draft != null && !draft.ended) return PetReplyFragment(draft.text, finished = false)
    val candidates = explicit.ifEmpty { following.takeWhile { it.role != ChatRole.USER }.filter { it.replyToMessageId == null } }
    val answer = candidates.asSequence().filter { it.role == ChatRole.ASSISTANT && it.actorType != "system" }
        .flatMap { it.parts.filterIsInstance<MessagePart.Text>().map(MessagePart.Text::text) }.joinToString("\n")
    return when {
        answer.isNotBlank() -> PetReplyFragment(answer, finished = true)
        draft != null -> PetReplyFragment(draft.text, finished = draft.ended)
        else -> null
    }
}
