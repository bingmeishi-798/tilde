package local.tilde.android.pet

import android.content.Context
import android.media.AudioAttributes
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import java.util.Locale

/** Speaks with an installed offline voice of the appropriate language. Calls belong to the main thread. */
internal class PetSpeechOutput(context: Context, private val onUnavailable: () -> Unit) : AutoCloseable {
    private val main = Handler(Looper.getMainLooper())
    private val pending = ArrayDeque<String>()
    private var currentId: String? = null
    private var nextId = 0L
    private var ready = false
    private var released = false
    private var reported = false
    private var voices = emptySet<Voice>()
    private val engine = TextToSpeech(context) { status -> main.post { initialize(status) } }
    private val watchdog = Runnable { unavailable() }

    init {
        main.postDelayed(watchdog, 5_000)
    }

    val speaking: Boolean get() = pending.isNotEmpty() || currentId != null

    private fun initialize(status: Int) {
        main.removeCallbacks(watchdog)
        if (released) return
        if (status != TextToSpeech.SUCCESS) return unavailable()
        voices = engine.voices.orEmpty().filterTo(mutableSetOf()) { !it.isNetworkConnectionRequired }
        if (voices.isEmpty()) return unavailable()
        engine.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) = Unit
            override fun onDone(utteranceId: String?) { main.post { completed(utteranceId) } }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) { main.post { completed(utteranceId, failed = true) } }
        })
        ready = true
        next()
    }

    fun speak(sentences: List<String>) {
        if (released || reported) return
        for (sentence in sentences) {
            if (pending.size >= MAX_PENDING_SENTENCES) break
            pending.addLast(sentence.take(TextToSpeech.getMaxSpeechInputLength()))
        }
        next()
    }

    private fun next() {
        if (!ready || currentId != null || pending.isEmpty() || released) return
        val sentence = pending.removeFirst()
        val language = if (sentence.any { Character.UnicodeScript.of(it.code) == Character.UnicodeScript.HAN }) "zh" else "en"
        val preferredCountry = if (language == "zh") "CN" else Locale.getDefault().country
        val voice = voices.asSequence().filter { it.locale.language == language }
            .maxWithOrNull(compareBy<Voice> { it.locale.country == preferredCountry }.thenBy { it.quality })
        if (voice == null || engine.setVoice(voice) != TextToSpeech.SUCCESS) return unavailable()
        val id = (++nextId).toString()
        currentId = id
        if (engine.speak(sentence, TextToSpeech.QUEUE_FLUSH, null, id) == TextToSpeech.SUCCESS) {
            main.postDelayed(watchdog, 60_000)
        } else {
            unavailable()
        }
    }

    private fun completed(id: String?, failed: Boolean = false) {
        if (released || currentId != id) return
        main.removeCallbacks(watchdog)
        currentId = null
        if (failed) unavailable() else next()
    }

    private fun unavailable() {
        interrupt()
        if (reported) return
        reported = true
        onUnavailable()
    }

    fun interrupt() {
        pending.clear()
        currentId = null
        if (ready) {
            main.removeCallbacks(watchdog)
            engine.stop()
        }
    }

    override fun close() {
        interrupt()
        released = true
        main.removeCallbacks(watchdog)
        engine.shutdown()
    }

    private companion object {
        const val MAX_PENDING_SENTENCES = 24
    }
}
