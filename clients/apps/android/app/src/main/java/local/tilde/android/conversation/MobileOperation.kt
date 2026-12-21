package local.tilde.android.conversation

import org.json.JSONObject
import java.time.LocalDate
import java.time.format.DateTimeParseException

private const val CALENDAR = "calendar.create_event"
private const val GOOGLE_TASKS = "google_tasks.create"
private const val SERVICE = "service.open"

sealed interface MobileOperation {
    data class CalendarEvent(val title: String, val startAt: Long, val endAt: Long) : MobileOperation
    data class GoogleTask(val title: String, val due: String?) : MobileOperation
    data class OpenService(val destination: Destination, val query: String?) : MobileOperation

    enum class Destination(val wire: String) {
        TAOBAO_ORDERS("taobao_orders"),
        TAOBAO_SEARCH("taobao_search"),
        RAILWAY_TICKETS("railway_tickets"),
    }

    companion object {
        internal fun parse(json: JSONObject): MobileOperation? = when (json.string("action")) {
            CALENDAR -> {
                val title = json.string("title")
                val start = json.optLongOrNull("startAt")
                val end = json.optLongOrNull("endAt")
                if (title.isNullOrBlank() || start == null || start <= 0 || end == null || end <= start) null
                else CalendarEvent(title, start, end)
            }
            GOOGLE_TASKS -> {
                val title = json.string("title")
                val due = json.string("due")
                if (title.isNullOrBlank() || (due != null && !isIsoDate(due))) null else GoogleTask(title, due)
            }
            SERVICE -> {
                val destination = Destination.entries.firstOrNull { it.wire == json.string("destination") }
                destination?.let { OpenService(it, json.string("query").takeIf { destination == Destination.TAOBAO_SEARCH }) }
            }
            else -> null
        }

        private fun isIsoDate(value: String): Boolean = try {
            value.length == 10 && LocalDate.parse(value).toString() == value
        } catch (_: DateTimeParseException) {
            false
        }
    }
}

internal fun MobileOperation.json(): JSONObject = when (this) {
    is MobileOperation.CalendarEvent -> JSONObject().put("action", CALENDAR).put("title", title)
        .put("startAt", startAt).put("endAt", endAt)
    is MobileOperation.GoogleTask -> JSONObject().put("action", GOOGLE_TASKS).put("title", title)
        .apply { due?.let { put("due", it) } }
    is MobileOperation.OpenService -> JSONObject().put("action", SERVICE).put("destination", destination.wire)
        .apply { query?.let { put("query", it) } }
}
