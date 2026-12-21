package local.tilde.android.pet

import kotlin.math.max

/** Two consecutive voiced frames rule out short transients; a quiet pause ends the turn. */
internal class PetSpeechTurn {
    enum class Action { NONE, START, FINISH }

    private var voicedFrames = 0
    private var startedAt: Long? = null
    private var lastVoiceAt = 0L

    fun frame(now: Long, loud: Boolean): Action {
        val started = startedAt
        if (started != null) {
            if (loud) lastVoiceAt = now
            if (now - lastVoiceAt >= 800 || now - started >= 60_000) {
                reset()
                return Action.FINISH
            }
            return Action.NONE
        }
        voicedFrames = if (loud) voicedFrames + 1 else 0
        if (voicedFrames < 2) return Action.NONE
        startedAt = now
        lastVoiceAt = now
        return Action.START
    }

    fun reset() {
        voicedFrames = 0
        startedAt = null
    }
}

internal fun ByteArray.isPetSpeech(): Boolean {
    var energy = 0L
    for (offset in 0 until size - 1 step 2) {
        val sample = pcmSample(offset)
        energy += sample.toLong() * sample
    }
    return energy / max(size / 2, 1) >= 320L * 320L
}

/** Consumes complete sentences from cumulative reply updates. The final update also releases its tail. */
internal class PetReplySpeech {
    private var cursor = 0

    fun append(text: String, finished: Boolean): List<String> {
        val sentences = mutableListOf<String>()
        var offset = cursor
        while (offset < text.length) {
            if (text[offset] == '`') {
                val fence = if (text.startsWith("```", offset)) "```" else "`"
                val end = text.indexOf(fence, offset + fence.length)
                if (end < 0) break
                offset = end + fence.length
                continue
            }
            val char = text[offset++]
            if (char in "。！？!?；;\n" || char == '.' && text.getOrNull(offset)?.isWhitespace() == true) {
                sentences.add(text.substring(cursor, offset).trim())
                cursor = offset
            }
        }
        if (finished && cursor < text.length) {
            sentences.add(text.substring(cursor).trim())
            cursor = text.length
        }
        return sentences.filter(String::isNotEmpty)
    }
}
