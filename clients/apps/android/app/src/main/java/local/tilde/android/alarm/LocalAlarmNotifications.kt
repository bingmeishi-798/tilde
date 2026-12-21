package local.tilde.android.alarm

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.provider.Settings
import local.tilde.android.R

internal object LocalAlarmNotifications {
    fun canPost(context: Context): Boolean {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (!appEnabled(context, manager)) return false
        if (manager.getNotificationChannel(CHANNEL) == null) {
            val channel = NotificationChannel(
                CHANNEL, context.getString(R.string.notify_channel_alarms), NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                setSound(
                    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
                    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build(),
                )
            }
            manager.createNotificationChannel(channel)
        }
        val channel = manager.getNotificationChannel(CHANNEL) ?: return false
        return channel.importance != NotificationManager.IMPORTANCE_NONE
    }

    fun settingsIntent(context: Context): Intent {
        val manager = context.getSystemService(NotificationManager::class.java)
        val channel = manager.getNotificationChannel(CHANNEL)
        val intent = if (appEnabled(context, manager) && channel != null) {
            Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL)
        } else {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        }
        return intent.putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
    }

    fun post(context: Context, requestId: String, whenDue: Long, label: String?, openApp: PendingIntent) {
        if (!canPost(context)) return
        val manager = context.getSystemService(NotificationManager::class.java)
        val title = context.getString(R.string.notify_alarm_due)
        val public = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_tilde_mark)
            .setContentTitle(title)
            .build()
        val notification = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_tilde_mark)
            .setContentTitle(title)
            .setCategory(Notification.CATEGORY_ALARM)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(public)
            .setContentIntent(openApp)
            .setWhen(whenDue)
            .setShowWhen(true)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .apply {
                if (label != null) {
                    setContentText(label)
                    setStyle(Notification.BigTextStyle().bigText(label))
                }
            }
            .build()
        if (context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        try {
            manager.notify(tag(requestId), ALARM_ID, notification)
        } catch (_: SecurityException) {
            // Android can revoke the permission while the alarm is being delivered.
        }
    }

    fun clear(context: Context, requestId: String) =
        context.getSystemService(NotificationManager::class.java).cancel(tag(requestId), ALARM_ID)

    private fun appEnabled(context: Context, manager: NotificationManager): Boolean =
        context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED &&
            manager.areNotificationsEnabled()

    private fun tag(requestId: String) = "local-alarm:$requestId"

    private const val CHANNEL = "local_alarms"
    private const val ALARM_ID = 1
}
