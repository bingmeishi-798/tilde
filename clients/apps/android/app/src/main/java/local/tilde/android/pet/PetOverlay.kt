package local.tilde.android.pet

import android.content.Context
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.view.Display
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.FrameLayout
import local.tilde.android.R
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.roundToInt

/** The pet is a small touch target. The rest of the display stays with the app underneath. */
internal class PetOverlay(context: Context, openChat: () -> Unit) : AutoCloseable {
    private val display = checkNotNull(context.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY))
    private val windowContext = context.createDisplayContext(display)
        .createWindowContext(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, null)
    private val windows = windowContext.getSystemService(WindowManager::class.java)
    private val size = (windowContext.resources.displayMetrics.density * 96).roundToInt()
    private val slop = ViewConfiguration.get(windowContext).scaledTouchSlop
    private val params = WindowManager.LayoutParams(size, size, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
        PixelFormat.TRANSLUCENT).apply {
        // Absolute display coordinates keep a drag independent of the interface language.
        gravity = Gravity.TOP or Gravity.LEFT
        title = "Tilde Pet"
    }
    private var anchorX = 0f
    private var anchorY = 0f
    private var downX = 0
    private var downY = 0
    private var dragging = false
    private var shown = false
    private val figure = PetFigure(windowContext)
    private val view = FrameLayout(windowContext).apply {
        val headroom = ceil(size * PET_MAX_LIFT).toInt()
        addView(figure, FrameLayout.LayoutParams(size, size - headroom, Gravity.BOTTOM))
        contentDescription = context.getString(R.string.pet_open_chat)
        setOnClickListener {
            figure.react()
            openChat()
        }
        setOnTouchListener { target, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    anchorX = event.rawX
                    anchorY = event.rawY
                    downX = params.x
                    downY = params.y
                    dragging = false
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - anchorX).roundToInt()
                    val dy = (event.rawY - anchorY).roundToInt()
                    if (dragging || abs(dx) > slop || abs(dy) > slop) {
                        dragging = true
                        position(downX + dx, downY + dy)
                    }
                }
                MotionEvent.ACTION_UP -> if (!dragging) target.performClick()
            }
            true
        }
    }

    fun show() {
        if (shown) return
        val safe = windows.currentWindowMetrics.bounds
        position(safe.right - size, safe.bottom - size * 2)
        windows.addView(view, params)
        shown = true
    }

    fun fit() = position(params.x, params.y)

    fun pose(next: PetPose) = figure.pose(next)

    private fun position(x: Int, y: Int) {
        val metrics = windows.currentWindowMetrics
        val insets = metrics.windowInsets.getInsetsIgnoringVisibility(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
        val width = metrics.bounds.width()
        val height = metrics.bounds.height()
        params.x = x.coerceIn(insets.left, (width - size - insets.right).coerceAtLeast(insets.left))
        params.y = y.coerceIn(insets.top, (height - size - insets.bottom).coerceAtLeast(insets.top))
        if (shown && view.isAttachedToWindow) windows.updateViewLayout(view, params)
    }

    override fun close() {
        if (!shown) return
        shown = false
        windows.removeViewImmediate(view)
    }
}
