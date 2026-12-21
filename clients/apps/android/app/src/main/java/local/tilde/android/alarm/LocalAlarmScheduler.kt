package local.tilde.android.alarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.provider.Settings
import android.util.Log
import local.tilde.android.MainActivity
import org.json.JSONException
import org.json.JSONObject

/** Device-local execution of a user-confirmed, one-time alarm. */
internal object LocalAlarmScheduler {
    enum class Result { SCHEDULED, MISSING_EXACT_ALARM_PERMISSION, MISSING_NOTIFICATIONS, INVALID_TIME, FAILED }
    enum class RecordedAction { TILDE, CLOCK_PENDING, CLOCK_HANDOFF }

    /** Checks permissions before the app takes responsibility for the request. */
    fun unavailable(context: Context): Result? = try {
        when {
            !context.getSystemService(AlarmManager::class.java).canScheduleExactAlarms() ->
                Result.MISSING_EXACT_ALARM_PERMISSION
            !LocalAlarmNotifications.canPost(context) -> Result.MISSING_NOTIFICATIONS
            else -> null
        }
    } catch (error: RuntimeException) {
        Log.w(TAG, "Could not check alarm permissions", error)
        Result.FAILED
    }

    fun exactAlarmSettingsIntent(context: Context): Intent = Intent(
        Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.fromParts("package", context.packageName, null),
    )

    fun notificationSettingsIntent(context: Context): Intent = LocalAlarmNotifications.settingsIntent(context)

    @Synchronized
    fun schedule(context: Context, requestId: String, triggerAtMillis: Long, label: String?): Result {
        if (triggerAtMillis <= System.currentTimeMillis()) return Result.INVALID_TIME
        if (requestId.isBlank()) return Result.FAILED
        val app = context.applicationContext
        unavailable(app)?.let { return it }

        val stored = store(app)
        val previous = stored.getString(requestId, null)
        if (SavedAlarm.decode(previous)?.action?.let { it != RecordedAction.TILDE } == true) return Result.FAILED
        val alarm = SavedAlarm(triggerAtMillis, label?.trim()?.takeIf(String::isNotEmpty))
        if (alarm.triggerAtMillis <= System.currentTimeMillis()) return Result.INVALID_TIME
        val result = arm(app, requestId, alarm.triggerAtMillis)
        if (result != Result.SCHEDULED) return result
        val value = alarm.encode()
        if (value == previous || stored.edit().putString(requestId, value).commit()) return Result.SCHEDULED

        // The OS registration and the saved reminder must agree after a failed write.
        stored.edit().putString(requestId, previous).apply()
        val old = SavedAlarm.decode(previous)
        if (old == null || arm(app, requestId, old.triggerAtMillis) != Result.SCHEDULED) {
            cancelRegistration(app, requestId)
        }
        Log.w(TAG, "Could not save local alarm")
        return Result.FAILED
    }

    @Synchronized
    fun recordedAction(context: Context, requestId: String): RecordedAction? =
        SavedAlarm.decode(store(context).getString(requestId, null))?.action

    @Synchronized
    fun beginClockHandoff(context: Context, requestId: String, triggerAtMillis: Long): Boolean {
        val stored = store(context)
        if (stored.contains(requestId)) return false
        val pending = SavedAlarm(triggerAtMillis, null, RecordedAction.CLOCK_PENDING)
        if (stored.edit().putString(requestId, pending.encode()).commit()) return true
        stored.edit().remove(requestId).apply()
        return false
    }

    @Synchronized
    fun finishClockHandoff(context: Context, requestId: String, sent: Boolean): Boolean {
        val stored = store(context)
        val previous = stored.getString(requestId, null)
        val pending = SavedAlarm.decode(previous) ?: return false
        if (pending.action != RecordedAction.CLOCK_PENDING) return false
        val edit = stored.edit()
        if (sent) edit.putString(requestId, pending.copy(action = RecordedAction.CLOCK_HANDOFF).encode())
        else edit.remove(requestId)
        if (edit.commit()) return true
        stored.edit().putString(requestId, previous).apply()
        return false
    }

    @Synchronized
    fun clearClockReceipt(context: Context, requestId: String) {
        if (recordedAction(context, requestId) == RecordedAction.CLOCK_HANDOFF) {
            store(context).edit().remove(requestId).apply()
        }
    }

    @Synchronized
    fun cancel(context: Context, requestId: String): Boolean {
        val app = context.applicationContext
        val stored = store(app)
        val previous = stored.getString(requestId, null)
        if (SavedAlarm.decode(previous)?.action?.let { it != RecordedAction.TILDE } == true) return false
        if (previous != null && !stored.edit().remove(requestId).commit()) {
            stored.edit().putString(requestId, previous).apply()
            return false
        }
        cancelRegistration(app, requestId)
        LocalAlarmNotifications.clear(app, requestId)
        return true
    }

    @Synchronized
    internal fun restore(context: Context) {
        val stored = store(context)
        val expired = stored.edit()
        val canArm = context.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()
        for ((requestId, value) in stored.all) {
            val alarm = SavedAlarm.decode(value as? String)
            if (alarm == null || alarm.triggerAtMillis <= System.currentTimeMillis()) {
                expired.remove(requestId)
            } else if (canArm && alarm.action == RecordedAction.TILDE) {
                arm(context, requestId, alarm.triggerAtMillis)
            }
        }
        expired.apply()
    }

    @Synchronized
    internal fun fire(context: Context, requestId: String) {
        val stored = store(context)
        val alarm = SavedAlarm.decode(stored.getString(requestId, null)) ?: return
        if (alarm.action != RecordedAction.TILDE) return
        if (alarm.triggerAtMillis > System.currentTimeMillis()) {
            // A previous delivery can already be queued when the alarm is moved later.
            arm(context, requestId, alarm.triggerAtMillis)
            return
        }
        stored.edit().remove(requestId).apply()
        LocalAlarmNotifications.post(context, requestId, alarm.triggerAtMillis, alarm.label, openApp(context))
    }

    private fun arm(context: Context, requestId: String, triggerAtMillis: Long): Result {
        val manager = context.getSystemService(AlarmManager::class.java)
        return try {
            if (!manager.canScheduleExactAlarms()) return Result.MISSING_EXACT_ALARM_PERMISSION
            val operation = PendingIntent.getBroadcast(context, 0, deliveryIntent(context, requestId), PendingIntent.FLAG_IMMUTABLE)
            val alarm = AlarmManager.AlarmClockInfo(triggerAtMillis, openApp(context))
            manager.setAlarmClock(alarm, operation)
            Result.SCHEDULED
        } catch (error: SecurityException) {
            Log.w(TAG, "Lost access to exact alarms", error)
            Result.MISSING_EXACT_ALARM_PERMISSION
        } catch (error: RuntimeException) {
            Log.w(TAG, "Could not schedule local alarm", error)
            Result.FAILED
        }
    }

    private fun cancelRegistration(context: Context, requestId: String) {
        val operation = PendingIntent.getBroadcast(
            context, 0, deliveryIntent(context, requestId), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_NO_CREATE,
        ) ?: return
        context.getSystemService(AlarmManager::class.java).cancel(operation)
        operation.cancel()
    }

    private fun deliveryIntent(context: Context, requestId: String): Intent =
        // Android compares intent data, so even request IDs with the same hash stay independent.
        Intent(context, LocalAlarmReceiver::class.java).setAction(FIRE_ACTION).setData(
            Uri.Builder().scheme("tilde-alarm").authority(context.packageName).appendPath(requestId).build(),
        )

    private fun openApp(context: Context): PendingIntent = PendingIntent.getActivity(
        context, 0, Intent(context, MainActivity::class.java)
            .setAction(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE,
    )

    private fun store(context: Context): SharedPreferences = context.getSharedPreferences("local_alarms", Context.MODE_PRIVATE)

    private data class SavedAlarm(
        val triggerAtMillis: Long,
        val label: String?,
        val action: RecordedAction = RecordedAction.TILDE,
    ) {
        fun encode(): String = JSONObject().put("triggerAtMillis", triggerAtMillis).put("label", label)
            .put("action", action.name).toString()

        companion object {
            fun decode(value: String?): SavedAlarm? {
                if (value == null) return null
                return try {
                    val json = JSONObject(value)
                    val actionName = json.optString("action", RecordedAction.TILDE.name)
                    val action = RecordedAction.entries.firstOrNull { it.name == actionName } ?: return null
                    SavedAlarm(json.getLong("triggerAtMillis"), json.optString("label").takeIf(String::isNotEmpty), action)
                } catch (_: JSONException) {
                    null
                }
            }
        }
    }

    internal const val FIRE_ACTION = "local.tilde.android.alarm.FIRE"
    private const val TAG = "LocalAlarmScheduler"
}
