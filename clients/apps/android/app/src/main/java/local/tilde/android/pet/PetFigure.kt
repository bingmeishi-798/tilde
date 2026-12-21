package local.tilde.android.pet

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.SystemClock
import android.view.View
import android.widget.ImageView
import androidx.dynamicanimation.animation.DynamicAnimation
import local.tilde.android.ui.theme.DesignMotion
import local.tilde.android.ui.theme.DesignSpring

/** Draws the pet inside the drag target and runs one frame timer while it is visible. */
internal class PetFigure(context: Context) : ImageView(context) {
    private val lift = DesignSpring(this, DynamicAnimation.TRANSLATION_Y)
    private val turn = DesignSpring(this, DynamicAnimation.ROTATION, DesignMotion.springRotation)
    private val stretchX = DesignSpring(this, DynamicAnimation.SCALE_X, DesignMotion.springScale)
    private val stretchY = DesignSpring(this, DynamicAnimation.SCALE_Y, DesignMotion.springScale)
    private var pose = PetPose.IDLE
    private var since = SystemClock.uptimeMillis()
    private var happySince: Long? = null
    private var last: PetFrame? = null
    private val pictures = mutableMapOf<PetPicture, Bitmap>()
    private val jog by lazy {
        val sheet = load("expressions/jogging.png", sampled = false)
        val width = sheet.width / 4
        val height = sheet.height / 2
        List(8) { cell -> Bitmap.createBitmap(sheet, cell % 4 * width, cell / 4 * height, width, height) }
    }
    private val tick = Runnable { drawFrame() }

    init {
        scaleType = ScaleType.FIT_CENTER
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun pose(next: PetPose) {
        if (pose == next) return
        pose = next
        since = SystemClock.uptimeMillis()
        drawFrame()
    }

    fun react() {
        if (!ValueAnimator.areAnimatorsEnabled()) return
        happySince = SystemClock.uptimeMillis()
        drawFrame()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        drawFrame()
    }

    override fun onDetachedFromWindow() {
        stopMotion()
        super.onDetachedFromWindow()
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (!isAttachedToWindow) return
        if (visibility == View.VISIBLE) drawFrame() else stopMotion()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        pivotX = w / 2f
        pivotY = h.toFloat()
        drawFrame()
    }

    private fun drawFrame() {
        removeCallbacks(tick)
        if (!isAttachedToWindow || windowVisibility != View.VISIBLE || height <= 0) return
        val now = SystemClock.uptimeMillis()
        val animated = ValueAnimator.areAnimatorsEnabled()
        val happy = happySince?.let { now - it }?.takeIf { it < PET_HAPPY_MILLIS && animated }
        if (happy == null) happySince = null
        val frame = if (happy == null) petFrame(pose, now - since, animated) else petFrame(PetPose.HAPPY, happy)
        if (frame.picture != last?.picture || frame.cell != last?.cell) setImageBitmap(bitmap(frame))
        last = frame
        lift.animateTo(-height * frame.lift)
        turn.animateTo(frame.turn)
        stretchX.animateTo(frame.width)
        stretchY.animateTo(frame.height)
        frame.afterMillis?.let { delay -> postDelayed(tick, delay) }
    }

    private fun stopMotion() {
        removeCallbacks(tick)
        lift.cancel()
        turn.cancel()
        stretchX.cancel()
        stretchY.cancel()
    }

    private fun bitmap(frame: PetFrame): Bitmap {
        val picture = frame.picture
        if (picture == PetPicture.JOG) return jog[frame.cell]
        return pictures.getOrPut(picture) {
            load(when (picture) {
                PetPicture.REST -> "default-pet-rest.png"
                PetPicture.BLINK -> "default-pet-rest-blink.png"
                PetPicture.SLEEP -> "expressions/sleeping.png"
                PetPicture.ALERT -> "default-pet.png"
                PetPicture.THINK -> "expressions/思考-托腮.png"
                PetPicture.MOUTH -> "default-pet-rest-mouth.png"
                PetPicture.HAPPY -> "expressions/眨眼-得意.png"
                PetPicture.JOG -> error("Jogging uses the sprite sheet")
            })
        }
    }

    private fun load(path: String, sampled: Boolean = true): Bitmap = context.assets.open("pet/$path").use {
        checkNotNull(BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = if (sampled) 2 else 1 }))
    }
}
