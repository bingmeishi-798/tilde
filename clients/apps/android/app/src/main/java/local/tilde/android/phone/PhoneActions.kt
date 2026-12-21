package local.tilde.android.phone

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions
import androidx.lifecycle.Lifecycle
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import local.tilde.android.conversation.MobileActionPreparation
import local.tilde.android.conversation.MobileOperation

/** Owns the Android and Google consent launchers for the current activity. Register before it starts. */
internal class PhoneActions(private val activity: ComponentActivity) {
    private val googleTasks = GoogleTasksAction(activity)
    private var pendingCalendarPermission: CompletableDeferred<Boolean>? = null
    private val calendarPermission = activity.registerForActivityResult(RequestMultiplePermissions()) {
        val pending = pendingCalendarPermission
        pendingCalendarPermission = null
        pending?.complete(canUseCalendar())
    }

    suspend fun prepare(operation: MobileOperation): MobileActionPreparation {
        if (!resumed()) return MobileActionPreparation.Unavailable
        return when (operation) {
            is MobileOperation.CalendarEvent -> prepareCalendar(operation)
            is MobileOperation.GoogleTask -> {
                when (val task = googleTasks.prepare()) {
                    is GoogleTasksPreparation.Ready -> {
                        awaitResumed()
                        MobileActionPreparation.Ready { isCurrent ->
                            if (isCurrent() && resumed()) task.create(operation.title, operation.due)
                            else MobileActionResult("unavailable")
                        }
                    }
                    is GoogleTasksPreparation.NotReady ->
                        if (task.result.outcome == "declined") MobileActionPreparation.Declined
                        else MobileActionPreparation.Unavailable
                }
            }
            is MobileOperation.OpenService -> MobileActionPreparation.Ready { isCurrent ->
                if (isCurrent() && resumed()) ServiceHandoff.open(activity, operation) else MobileActionResult("unavailable")
            }
        }
    }

    private suspend fun prepareCalendar(event: MobileOperation.CalendarEvent): MobileActionPreparation {
        when (requestCalendarPermission()) {
            true -> Unit
            false -> return MobileActionPreparation.Declined
            null -> return MobileActionPreparation.Unavailable
        }
        awaitResumed()
        val resolver = activity.contentResolver
        val calendar = withContext(Dispatchers.IO) { CalendarEvents.writableCalendar(resolver) }
            ?: return MobileActionPreparation.Unavailable
        if (!resumed()) return MobileActionPreparation.Unavailable
        return MobileActionPreparation.Ready { isCurrent ->
            withContext(Dispatchers.IO) {
                if (isCurrent() && resumed() && canUseCalendar()) CalendarEvents.insert(resolver, calendar, event)
                else MobileActionResult("unavailable")
            }
        }
    }

    private suspend fun requestCalendarPermission(): Boolean? {
        if (canUseCalendar()) return true
        if (pendingCalendarPermission != null) return null
        val pending = CompletableDeferred<Boolean>()
        pendingCalendarPermission = pending
        try {
            calendarPermission.launch(CALENDAR_PERMISSIONS)
        } catch (_: RuntimeException) {
            pendingCalendarPermission = null
            return null
        }
        return pending.await()
    }

    private fun canUseCalendar(): Boolean = CALENDAR_PERMISSIONS.all {
        activity.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED
    }

    private fun resumed(): Boolean = activity.lifecycle.currentStateFlow.value == Lifecycle.State.RESUMED

    private suspend fun awaitResumed() {
        activity.lifecycle.currentStateFlow.first { it == Lifecycle.State.RESUMED }
    }

    private companion object {
        val CALENDAR_PERMISSIONS = arrayOf(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)
    }
}
