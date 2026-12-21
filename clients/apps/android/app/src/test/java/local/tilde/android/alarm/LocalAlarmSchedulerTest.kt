package local.tilde.android.alarm

import android.Manifest
import android.app.AlarmManager
import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Looper
import android.provider.Settings
import local.tilde.android.alarm.LocalAlarmScheduler.Result
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode
import org.robolectric.shadows.ShadowAlarmManager
import org.robolectric.shadows.ShadowSystem
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration

@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [35], application = Application::class, qualifiers = "en",
    instrumentedPackages = ["local.tilde.android.alarm"],
)
@LooperMode(LooperMode.Mode.PAUSED)
class LocalAlarmSchedulerTest {
    private val app get() = RuntimeEnvironment.getApplication()
    private val alarms get() = app.getSystemService(AlarmManager::class.java)
    private val notifications get() = app.getSystemService(NotificationManager::class.java)
    private val scheduled get() = shadowOf(alarms).scheduledAlarms
    // Robolectric intercepts the alarm code's wall clock, but leaves the JUnit class's calls alone.
    private val nowMillis get() = ShadowSystem.currentTimeMillis()

    @Before
    fun allowAlarmsAndNotifications() {
        ShadowAlarmManager.setCanScheduleExactAlarms(true)
        ShadowAlarmManager.setAutoSchedule(false)
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
    }

    @Test
    fun `offers the correct settings when alarms or notifications are blocked`() {
        val target = nowMillis + 60_000
        ShadowAlarmManager.setCanScheduleExactAlarms(false)
        assertEquals(Result.MISSING_EXACT_ALARM_PERMISSION, LocalAlarmScheduler.unavailable(app))
        assertEquals(Result.MISSING_EXACT_ALARM_PERMISSION, LocalAlarmScheduler.schedule(app, "alarm-1", target, null))
        val alarmSettings = LocalAlarmScheduler.exactAlarmSettingsIntent(app)
        assertEquals(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, alarmSettings.action)
        assertEquals("package:${app.packageName}", alarmSettings.dataString)

        ShadowAlarmManager.setCanScheduleExactAlarms(true)
        shadowOf(app).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)
        assertEquals(Result.MISSING_NOTIFICATIONS, LocalAlarmScheduler.unavailable(app))
        assertEquals(Result.MISSING_NOTIFICATIONS, LocalAlarmScheduler.schedule(app, "alarm-1", target, null))
        assertEquals(Settings.ACTION_APP_NOTIFICATION_SETTINGS, LocalAlarmScheduler.notificationSettingsIntent(app).action)
        assertTrue(scheduled.isEmpty())
        assertNull(shadowOf(app).nextStartedActivity)
    }

    @Test
    fun `a past time does not become an immediate alarm`() {
        assertEquals(Result.INVALID_TIME, LocalAlarmScheduler.schedule(app, "expired", nowMillis - 1, null))
        assertTrue(scheduled.isEmpty())
    }

    @Test
    fun `a Clock handoff does not trigger a second launch or register a Tilde alarm on restore`() {
        val target = nowMillis + 60_000
        assertTrue(LocalAlarmScheduler.beginClockHandoff(app, "clock", target))
        assertTrue(LocalAlarmScheduler.finishClockHandoff(app, "clock", sent = true))
        assertEquals(LocalAlarmScheduler.RecordedAction.CLOCK_HANDOFF, LocalAlarmScheduler.recordedAction(app, "clock"))
        assertEquals(false, LocalAlarmScheduler.beginClockHandoff(app, "clock", target))
        assertEquals(Result.FAILED, LocalAlarmScheduler.schedule(app, "clock", target, null))
        LocalAlarmScheduler.restore(app)
        assertTrue(scheduled.isEmpty())
    }

    @Test
    fun `retrying one request leaves one wakeup and preserves other requests`() {
        val now = nowMillis
        // These two IDs collide as Java string hashes, but identify different reminders.
        assertEquals(Result.SCHEDULED, LocalAlarmScheduler.schedule(app, "FB", now + 60_000, "First"))
        assertEquals(Result.SCHEDULED, LocalAlarmScheduler.schedule(app, "Ea", now + 120_000, "Second"))
        assertEquals(Result.SCHEDULED, LocalAlarmScheduler.schedule(app, "FB", now + 180_000, "Updated"))

        assertEquals(2, scheduled.size)
        assertEquals(setOf(now + 120_000, now + 180_000), scheduled.map { it.alarmClockInfo?.triggerTime }.toSet())
        assertTrue(scheduled.all { it.getType() == AlarmManager.RTC_WAKEUP })
    }

    @Test
    fun `reboot restores the confirmed future time and excludes missed and cancelled alarms`() {
        val now = nowMillis
        assertEquals(Result.SCHEDULED, LocalAlarmScheduler.schedule(app, "expired", now + 60_000, null))
        assertEquals(Result.SCHEDULED, LocalAlarmScheduler.schedule(app, "future/1", now + 180_000, "Medicine"))
        assertEquals(Result.SCHEDULED, LocalAlarmScheduler.schedule(app, "cancelled", now + 240_000, null))
        assertTrue(LocalAlarmScheduler.cancel(app, "cancelled"))
        assertEquals(2, scheduled.size)
        val future = scheduled.single { it.alarmClockInfo?.triggerTime == now + 180_000 }
        val originalIntent = shadowOf(future.operation).savedIntent

        // A reboot loses the alarm registrations and their pending intents.
        scheduled.forEach { requireNotNull(it.operation).cancel() }
        alarms.cancelAll()
        ShadowSystemClock.advanceBy(Duration.ofSeconds(90))
        broadcast(Intent(Intent.ACTION_BOOT_COMPLETED).setPackage(app.packageName))

        val restored = scheduled.single()
        assertEquals(now + 180_000, restored.alarmClockInfo?.triggerTime)
        assertTrue(originalIntent.filterEquals(shadowOf(restored.operation).savedIntent))
        alarms.cancelAll()
        broadcast(Intent(Intent.ACTION_MY_PACKAGE_REPLACED).setPackage(app.packageName))
        assertEquals(now + 180_000, scheduled.single().alarmClockInfo?.triggerTime)
        ShadowSystemClock.advanceBy(Duration.ofSeconds(90))
        shadowOf(alarms).fireAlarm(scheduled.single())
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals("Medicine", shadowOf(notifications).allNotifications.single().extras.getString(Notification.EXTRA_TEXT))
    }

    @Test
    fun `regaining exact alarm access restores only future saved alarms`() {
        val now = nowMillis
        assertEquals(Result.SCHEDULED, LocalAlarmScheduler.schedule(app, "expired", now + 60_000, null))
        assertEquals(Result.SCHEDULED, LocalAlarmScheduler.schedule(app, "future", now + 180_000, null))
        alarms.cancelAll()
        ShadowAlarmManager.setCanScheduleExactAlarms(false)
        ShadowSystemClock.advanceBy(Duration.ofSeconds(90))
        broadcast(Intent(Intent.ACTION_BOOT_COMPLETED).setPackage(app.packageName))
        assertTrue(scheduled.isEmpty())

        ShadowAlarmManager.setCanScheduleExactAlarms(true)
        broadcast(Intent(AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED).setPackage(app.packageName))
        assertEquals(now + 180_000, scheduled.single().alarmClockInfo?.triggerTime)
    }

    @Test
    fun `the due alarm posts a private alarm-sound notification without starting an activity`() {
        val whenDue = nowMillis + 60_000
        assertEquals(Result.SCHEDULED, LocalAlarmScheduler.schedule(app, "phone-alarm", whenDue, "Check in"))
        val delivery = scheduled.single()
        val intent = shadowOf(delivery.operation).savedIntent
        ShadowSystemClock.advanceBy(Duration.ofSeconds(60))
        shadowOf(alarms).fireAlarm(delivery)
        shadowOf(Looper.getMainLooper()).idle()

        val notification = shadowOf(notifications).allNotifications.single()
        assertEquals(Notification.CATEGORY_ALARM, notification.category)
        assertEquals(Notification.VISIBILITY_PRIVATE, notification.visibility)
        assertEquals("Check in", notification.extras.getString(Notification.EXTRA_TEXT))
        assertNotNull(notification.publicVersion)
        assertNull(notification.publicVersion.extras.getString(Notification.EXTRA_TEXT))
        val channel = notifications.getNotificationChannel(notification.channelId)
        assertEquals(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM), channel.sound)
        assertEquals(AudioAttributes.USAGE_ALARM, channel.audioAttributes.usage)
        assertNull(shadowOf(app).nextStartedActivity)

        assertTrue(LocalAlarmScheduler.cancel(app, "phone-alarm"))
        broadcast(intent)
        assertTrue(shadowOf(notifications).allNotifications.isEmpty())
    }

    private fun broadcast(intent: Intent) {
        app.sendBroadcast(intent)
        shadowOf(Looper.getMainLooper()).idle()
    }
}
