package local.tilde.android.pet

internal enum class PetPose { IDLE, LISTENING, THINKING, SPEAKING, HAPPY }

internal enum class PetPicture { REST, BLINK, SLEEP, ALERT, THINK, JOG, MOUTH, HAPPY }

internal data class PetFrame(
    val picture: PetPicture,
    val afterMillis: Long? = null,
    val lift: Float = 0f,
    val turn: Float = 0f,
    val width: Float = 1f,
    val height: Float = 1f,
    val cell: Int = 0,
)

internal const val PET_HAPPY_MILLIS = 1_260L
internal const val PET_MAX_LIFT = 0.09f
private const val REST_AFTER_MILLIS = 45_000L
private const val JOG_AFTER_MILLIS = 30_000L

/** The desktop poses and sprite cadence. The view springs between these targets. */
internal fun petFrame(pose: PetPose, elapsed: Long, animated: Boolean = true): PetFrame {
    if (!animated) return PetFrame(when (pose) {
        PetPose.IDLE -> PetPicture.REST
        PetPose.LISTENING -> PetPicture.ALERT
        PetPose.THINKING -> PetPicture.THINK
        PetPose.SPEAKING -> PetPicture.MOUTH
        PetPose.HAPPY -> PetPicture.HAPPY
    })
    return when (pose) {
        PetPose.IDLE -> restingFrame(elapsed)
        PetPose.LISTENING -> swayFrame(PetPicture.ALERT, elapsed, 1_050, 1.5f, 0.02f)
        PetPose.THINKING -> if (elapsed < JOG_AFTER_MILLIS) {
            val sway = swayFrame(PetPicture.THINK, elapsed, 1_400, 2f, 0.01f)
            sway.copy(afterMillis = minOf(checkNotNull(sway.afterMillis), JOG_AFTER_MILLIS - elapsed))
        } else {
            val running = elapsed - JOG_AFTER_MILLIS
            val cell = ((running / 120) % 8).toInt()
            PetFrame(PetPicture.JOG, untilStep(running, 120), lift = if (cell % 4 >= 2) 0.02f else 0f, cell = cell)
        }
        PetPose.SPEAKING -> {
            val mouth = elapsed / 150 % 2 == 0L
            PetFrame(if (mouth) PetPicture.MOUTH else PetPicture.REST, untilStep(elapsed, 150),
                lift = if (mouth) 0.012f else 0f, height = if (mouth) 1.012f else 1f)
        }
        PetPose.HAPPY -> {
            val hop = elapsed % 420
            when {
                hop < 147 -> PetFrame(PetPicture.HAPPY, 147 - hop, lift = PET_MAX_LIFT, width = 0.97f, height = 1.04f)
                hop < 273 -> PetFrame(PetPicture.HAPPY, 273 - hop, width = 1.03f, height = 0.97f)
                else -> PetFrame(PetPicture.HAPPY, 420 - hop)
            }
        }
    }
}

private fun restingFrame(elapsed: Long): PetFrame {
    val sleeping = elapsed >= REST_AFTER_MILLIS
    val breathStep = if (sleeping) 2_200L else 2_100L
    val raised = elapsed / breathStep % 2 == 1L
    val wait = untilStep(elapsed, breathStep)
    if (sleeping) return PetFrame(PetPicture.SLEEP, wait, width = if (raised) 1.012f else 1f,
        height = if (raised) 1.025f else 1f)

    val blink = elapsed % 4_900
    val closed = blink >= 4_720
    val nextBlink = (if (closed) 4_900 else 4_720) - blink
    return PetFrame(if (closed) PetPicture.BLINK else PetPicture.REST,
        minOf(wait, nextBlink, REST_AFTER_MILLIS - elapsed), lift = if (raised) 0.012f else 0f,
        width = if (raised) 1.012f else 1f, height = if (raised) 0.99f else 1f)
}

private fun swayFrame(picture: PetPicture, elapsed: Long, step: Long, degrees: Float, lift: Float): PetFrame {
    val raised = elapsed / step % 2 == 1L
    return PetFrame(picture, untilStep(elapsed, step), if (raised) lift else 0f, if (raised) degrees else -degrees)
}

private fun untilStep(elapsed: Long, step: Long): Long = step - elapsed % step
