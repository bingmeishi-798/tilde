package local.tilde.android.phone

import android.content.ContentResolver
import android.content.ContentValues
import android.provider.CalendarContract.Calendars
import android.provider.CalendarContract.Events
import androidx.core.os.bundleOf
import local.tilde.android.conversation.MobileOperation
import java.time.ZoneId

internal object CalendarEvents {
    fun writableCalendar(resolver: ContentResolver): Long? = try {
        val query = bundleOf(
            ContentResolver.QUERY_ARG_SQL_SELECTION to "${Calendars.VISIBLE} = ? AND ${Calendars.CALENDAR_ACCESS_LEVEL} >= ?",
            ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS to arrayOf("1", Calendars.CAL_ACCESS_CONTRIBUTOR.toString()),
            ContentResolver.QUERY_ARG_SQL_SORT_ORDER to "${Calendars.IS_PRIMARY} DESC, ${Calendars._ID} ASC",
            ContentResolver.QUERY_ARG_LIMIT to 1,
        )
        resolver.query(Calendars.CONTENT_URI, arrayOf(Calendars._ID, Calendars.IS_PRIMARY), query, null)?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getLong(0).takeIf { it > 0 } else null
        }
    } catch (_: RuntimeException) {
        null
    }

    fun insert(resolver: ContentResolver, calendarId: Long, event: MobileOperation.CalendarEvent): MobileActionResult {
        val values = ContentValues().apply {
            put(Events.CALENDAR_ID, calendarId)
            put(Events.TITLE, event.title)
            put(Events.DTSTART, event.startAt)
            put(Events.DTEND, event.endAt)
            put(Events.EVENT_TIMEZONE, ZoneId.systemDefault().id)
        }
        return try {
            val id = resolver.insert(Events.CONTENT_URI, values)?.lastPathSegment?.toLongOrNull()?.takeIf { it > 0 }
            if (id == null) MobileActionResult("unknown") else MobileActionResult("created", id.toString())
        } catch (_: SecurityException) {
            MobileActionResult("unavailable")
        } catch (_: IllegalArgumentException) {
            MobileActionResult("unavailable")
        } catch (_: RuntimeException) {
            MobileActionResult("unknown")
        }
    }
}
