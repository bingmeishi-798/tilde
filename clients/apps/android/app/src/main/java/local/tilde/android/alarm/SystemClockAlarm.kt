package local.tilde.android.alarm

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.AlarmClock
import android.util.Log
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.ZoneId

internal object SystemClockAlarm {
    enum class Result { HANDED_OFF, CHECK_CLOCK, FAILED }

    private val defaultActivities = PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong())

    fun canOpen(context: Context, triggerAt: Long, now: Long): Boolean {
        val target = intent(triggerAt, "", now, ZoneId.systemDefault()) ?: return false
        return clockComponent(context, target) != null
    }

    suspend fun open(
        activity: Activity,
        requestId: String,
        triggerAt: Long,
        label: String,
        isCurrent: () -> Boolean,
        skipUi: Boolean = false,
    ): Result {
        if (!isCurrent()) return Result.FAILED
        val request = intent(triggerAt, label, System.currentTimeMillis(), ZoneId.systemDefault(), skipUi) ?: return Result.FAILED
        val clock = clockComponent(activity, request) ?: return Result.FAILED
        val reserved = withContext(Dispatchers.IO) {
            isCurrent() && LocalAlarmScheduler.beginClockHandoff(activity, requestId, triggerAt)
        }
        if (!reserved) return Result.CHECK_CLOCK

        // The Clock app can act as soon as Android launches it. Keep the local marker
        // if the process stops before it can record the result.
        val sent = try {
            val target = intent(triggerAt, label, System.currentTimeMillis(), ZoneId.systemDefault(), skipUi)
            if (target == null || !isCurrent()) false else {
                activity.startActivity(target.setComponent(clock))
                true
            }
        } catch (error: RuntimeException) {
            Log.w(TAG, "Could not open the Clock app", error)
            false
        }
        val recorded = withContext(NonCancellable + Dispatchers.IO) {
            LocalAlarmScheduler.finishClockHandoff(activity, requestId, sent)
        }
        return when {
            !sent -> Result.FAILED
            recorded -> Result.HANDED_OFF
            else -> Result.CHECK_CLOCK
        }
    }

    // Android can resolve to its app chooser, which cannot accept an alarm on behalf of a Clock app.
    private fun clockComponent(context: Context, intent: Intent): ComponentName? {
        val manager = context.packageManager
        val resolved = manager.resolveActivity(intent, defaultActivities)?.activityInfo ?: return null
        val candidate = ComponentName(resolved.packageName, resolved.name)
        return candidate.takeIf {
            manager.queryIntentActivities(intent, defaultActivities).any { match ->
                val activity = match.activityInfo
                activity?.packageName == candidate.packageName && activity.name == candidate.className
            }
        }
    }

    // The Clock intent takes a time of day. Use it only for the next unambiguous occurrence.
    internal fun intent(triggerAt: Long, label: String, now: Long, zone: ZoneId, skipUi: Boolean = false): Intent? {
        if (triggerAt <= now) return null
        val target = Instant.ofEpochMilli(triggerAt).atZone(zone).toLocalDateTime()
        if (target.second != 0 || target.nano != 0 || zone.rules.getValidOffsets(target).size != 1) return null
        val current = Instant.ofEpochMilli(now).atZone(zone).toLocalDateTime()
        val today = current.toLocalDate().atTime(target.toLocalTime())
        val next = if (today.isAfter(current)) today else today.plusDays(1)
        if (target != next) return null

        return Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, target.hour)
            .putExtra(AlarmClock.EXTRA_MINUTES, target.minute)
            .putExtra(AlarmClock.EXTRA_SKIP_UI, skipUi)
            .apply { if (label.isNotBlank()) putExtra(AlarmClock.EXTRA_MESSAGE, label) }
    }

    private const val TAG = "SystemClockAlarm"
}
