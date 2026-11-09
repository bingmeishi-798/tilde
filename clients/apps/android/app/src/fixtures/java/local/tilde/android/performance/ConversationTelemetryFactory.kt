package local.tilde.android.performance

import android.view.Window
import local.tilde.android.chat.render.ChatTimelineView

object ConversationTelemetryFactory {
    fun create(window: Window, timeline: ChatTimelineView): ConversationTelemetry = FrameTelemetry(window, timeline)
}
