package local.tilde.android.chat.render

import android.content.Intent
import android.graphics.PointF
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import androidx.activity.ComponentActivity
import kotlinx.coroutines.runBlocking
import local.tilde.android.R
import local.tilde.android.chat.model.ChatMessage
import local.tilde.android.chat.model.ChatRole
import local.tilde.android.scroll.widget.ScrollContainer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.Duration

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ChatMessageLinksTest {
    @Test fun `a single tap on the end of a Markdown link opens its URL`() {
        withCell(markdownMessage()) { activity, cell, item ->
            cell.tap(textPoint(cell, item, "guide", fraction = 0.85f))

            val intent = shadowOf(activity).nextStartedActivity
            assertEquals(Intent.ACTION_VIEW, intent?.action)
            assertEquals("https://example.org/guide?topic=chat", intent?.dataString)

            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ViewConfiguration.getDoubleTapTimeout() + 1L))
            cell.tap(textPoint(cell, item, ",", fraction = 0.15f))
            assertNull(shadowOf(activity).nextStartedActivity)
        }
    }

    @Test fun `a single tap opens a pasted URL in a user bubble`() {
        withCell(message("Visit http://example.org/guide for more", ChatRole.USER)) { activity, cell, item ->
            cell.tap(textPoint(cell, item, "/guide"))

            val intent = shadowOf(activity).nextStartedActivity
            assertEquals(Intent.ACTION_VIEW, intent?.action)
            assertEquals("http://example.org/guide", intent?.dataString)
        }
    }

    @Test fun `only absolute web destinations can open from a message`() {
        val text = "Try [first](mailto:help@example.org) or [second](https:///guide)"
        val tree = """[["p",["Try ",["a",["first"],{"href":"mailto:help@example.org"}]," or ",
            ["a",["second"],{"href":"https:///guide"}]]]]"""
        withCell(message(text, markdown = tree)) { activity, cell, item ->
            cell.tap(textPoint(cell, item, "first"))
            assertNull(shadowOf(activity).nextStartedActivity)

            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ViewConfiguration.getDoubleTapTimeout() + 1L))
            cell.tap(textPoint(cell, item, "second"))

            assertNull(shadowOf(activity).nextStartedActivity)
        }
    }

    @Test fun `holding down on a link still opens the message menu`() {
        withCell(markdownMessage()) { activity, cell, item ->
            val pressed = mutableListOf<Long>()
            cell.onLongPress = { pressed += it.message.id }
            val point = textPoint(cell, item, "guide")
            val downTime = SystemClock.uptimeMillis()
            cell.touch(MotionEvent.ACTION_DOWN, point, downTime)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ViewConfiguration.getLongPressTimeout() + 1L))
            cell.touch(MotionEvent.ACTION_UP, point, downTime)

            assertEquals(listOf(item.message.id), pressed)
            assertNull(shadowOf(activity).nextStartedActivity)
        }
    }

    @Test fun `a tap opens a link where it appears in a scrolled table`() {
        val wide = "A wide first column ".repeat(20).trimEnd()
        val tree = """[["table",[["tr",[["td",["$wide"]],
            ["td",[["a",["Reference"],{"href":"https://example.org/table"}]]]]]]]]"""
        withCell(message("| $wide | [Reference](https://example.org/table) |", markdown = tree)) { activity, cell, item ->
            val table = item.blocks.filterIsInstance<PreparedContentBlock.Table>().single()
            val scroller = cell.getChildAt(0) as ScrollContainer
            scroller.scrollOffset = table.contentWidthPx - table.viewportWidthPx
            layout(cell)
            assertTrue(scroller.scrollOffset > 0)

            val reference = table.cells.last()
            val point = PointF(
                scroller.left + reference.leftPx - scroller.scrollOffset + reference.layout.getPrimaryHorizontal(3),
                scroller.top + reference.topPx + reference.layout.getLineBottom(0) / 2f,
            )
            assertTrue(point.x >= scroller.left && point.x < scroller.right)
            cell.tap(point)

            assertEquals("https://example.org/table", shadowOf(activity).nextStartedActivity?.dataString)
        }
    }

    private fun markdownMessage() = message(
        "Read the [guide](https://example.org/guide?topic=chat), then continue.",
        markdown = """[["p",["Read the ",["a",["guide"],{"href":"https://example.org/guide?topic=chat"}],", then continue."]]]""",
    )

    private fun message(text: String, role: ChatRole = ChatRole.AGENT, markdown: String? = null) = ChatMessage(
        id = 1L, conversationId = "link-test", turnId = "turn", role = role, text = text, createdAt = 0,
        markdown = markdown,
    )

    private fun withCell(message: ChatMessage, test: (ComponentActivity, ChatMessageCell, PreparedChatMessage) -> Unit) {
        val item = runBlocking {
            MessageLayoutPrecomputer(bubbles = true).prepareChanged(
                emptyList(), listOf(message), viewportWidthPx = WIDTH, density = 3f, fontScale = 1f, darkTheme = false,
            ).single()
        }
        Robolectric.buildActivity(ComponentActivity::class.java).use { controller ->
            val activity = controller.get().apply { setTheme(R.style.Theme_Chat) }
            controller.setup()
            val cell = ChatMessageCell(activity).apply { bind(item) }
            activity.setContentView(cell)
            layout(cell)
            test(activity, cell, item)
        }
    }

    private fun layout(cell: ChatMessageCell) {
        cell.measure(View.MeasureSpec.makeMeasureSpec(WIDTH, View.MeasureSpec.EXACTLY), View.MeasureSpec.UNSPECIFIED)
        cell.layout(0, 0, cell.measuredWidth, cell.measuredHeight)
    }

    private fun textPoint(cell: ChatMessageCell, item: PreparedChatMessage, text: String, fraction: Float = 0.5f): PointF {
        val block = item.blocks.filterIsInstance<PreparedContentBlock.Text>().first { text in it.layout.text }
        val layout = block.layout
        val offset = layout.text.indexOf(text) + text.lastIndex
        val line = layout.getLineForOffset(offset)
        val left = if (item.message.role == ChatRole.USER) cell.width - item.sideMarginPx - item.bubbleWidthPx
            else item.sideMarginPx
        val start = layout.getPrimaryHorizontal(offset)
        val end = layout.getPrimaryHorizontal(offset + 1)
        return PointF(
            left + item.horizontalPaddingPx + block.padPx + block.leftInsetPx + start + (end - start) * fraction,
            block.yOffsetPx + block.padPx + (layout.getLineTop(line) + layout.getLineBottom(line)) / 2f,
        )
    }

    private fun ChatMessageCell.tap(point: PointF) {
        val downTime = SystemClock.uptimeMillis()
        touch(MotionEvent.ACTION_DOWN, point, downTime)
        touch(MotionEvent.ACTION_UP, point, downTime)
    }

    private fun ChatMessageCell.touch(action: Int, point: PointF, downTime: Long) {
        val event = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, point.x, point.y, 0)
        dispatchTouchEvent(event)
        event.recycle()
    }

    private companion object {
        const val WIDTH = 1080
    }
}
