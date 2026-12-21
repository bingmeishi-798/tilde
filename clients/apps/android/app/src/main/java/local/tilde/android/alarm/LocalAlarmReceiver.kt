package local.tilde.android.alarm

import android.app.AlarmManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import local.tilde.android.ui.Background

class LocalAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        val work: () -> Unit = when (intent.action) {
            LocalAlarmScheduler.FIRE_ACTION -> intent.data?.lastPathSegment?.let { requestId ->
                { LocalAlarmScheduler.fire(app, requestId) }
            } ?: return
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED,
            AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED -> {
                { LocalAlarmScheduler.restore(app) }
            }
            else -> return
        }
        val pending = goAsync()
        CoroutineScope(Background.files).launch {
            try {
                work()
            } finally {
                pending?.finish()
            }
        }
    }
}
