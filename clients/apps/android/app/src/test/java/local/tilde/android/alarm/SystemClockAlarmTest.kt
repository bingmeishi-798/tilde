package local.tilde.android.alarm

import android.app.Activity
import android.app.Application
import android.content.ComponentName
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.pm.ResolveInfo
import android.provider.AlarmClock
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSystem
import java.time.Instant
import java.time.ZoneId

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class, instrumentedPackages = ["local.tilde.android.alarm"])
class SystemClockAlarmTest {
    private val shanghai = ZoneId.of("Asia/Shanghai")
    private val noon = Instant.parse("2026-12-03T04:00:00Z").toEpochMilli()

    @Test fun `the public Clock intent carries the requested time and opens the Clock interface`() {
        val intent = requireNotNull(SystemClockAlarm.intent(noon, "Lunch", noon - 60_000, shanghai))
        assertEquals(AlarmClock.ACTION_SET_ALARM, intent.action)
        assertEquals(12, intent.getIntExtra(AlarmClock.EXTRA_HOUR, -1))
        assertEquals(0, intent.getIntExtra(AlarmClock.EXTRA_MINUTES, -1))
        assertEquals("Lunch", intent.getStringExtra(AlarmClock.EXTRA_MESSAGE))
        assertEquals(false, intent.getBooleanExtra(AlarmClock.EXTRA_SKIP_UI, true))
    }

    @Test fun `the Clock intent can only express the next matching minute`() {
        assertNotNull(SystemClockAlarm.intent(noon, "", noon - 23 * 3_600_000, shanghai))
        assertNull(SystemClockAlarm.intent(noon, "", noon - 25 * 3_600_000, shanghai))
        assertNull(SystemClockAlarm.intent(noon, "", noon, shanghai))
        assertNull(SystemClockAlarm.intent(noon + 30_000, "", noon - 60_000, shanghai))
        val repeatedTime = Instant.parse("2026-11-01T05:30:00Z").toEpochMilli()
        assertNull(SystemClockAlarm.intent(repeatedTime, "", repeatedTime - 60_000, ZoneId.of("America/New_York")))
    }

    @Test fun `an explicit phone command can hand the next matching minute to Clock without showing its editor`() {
        val intent = requireNotNull(SystemClockAlarm.intent(noon, "Lunch", noon - 60_000, shanghai, skipUi = true))
        assertEquals(AlarmClock.ACTION_SET_ALARM, intent.action)
        assertEquals(true, intent.getBooleanExtra(AlarmClock.EXTRA_SKIP_UI, false))
    }

    @Test fun `the Android app chooser does not make a Clock handoff available`() {
        val app = RuntimeEnvironment.getApplication()
        val intent = Intent(AlarmClock.ACTION_SET_ALARM)
        shadowOf(app.packageManager).apply {
            setShouldShowActivityChooser(true)
            addResolveInfoForIntent(intent, clockHandler(ComponentName("example.clock", "example.clock.SetAlarm")))
            addResolveInfoForIntent(intent, clockHandler(ComponentName("example.other", "example.other.SetAlarm")))
        }

        val selected = requireNotNull(intent.resolveActivity(app.packageManager))
        assertEquals("android", selected.packageName)
        assertFalse(SystemClockAlarm.canOpen(app, noon, noon - 60_000))
    }

    @Test fun `a Clock handoff explicitly addresses the selected clock activity`() = runBlocking<Unit> {
        Robolectric.buildActivity(Activity::class.java).setup().use { controller ->
            val activity = controller.get()
            val clock = ComponentName("example.clock", "example.clock.SetAlarm")
            shadowOf(activity.packageManager).addResolveInfoForIntent(Intent(AlarmClock.ACTION_SET_ALARM), clockHandler(clock))
            val minute = (ShadowSystem.currentTimeMillis() / 60_000 + 2) * 60_000

            assertEquals(SystemClockAlarm.Result.HANDED_OFF,
                SystemClockAlarm.open(activity, "clock-target", minute, "Lunch", { true }, skipUi = true))
            val sent = requireNotNull(shadowOf(activity).nextStartedActivity)
            assertEquals(clock, sent.component)
            assertEquals(true, sent.getBooleanExtra(AlarmClock.EXTRA_SKIP_UI, false))
        }
    }

    private fun clockHandler(component: ComponentName) = ResolveInfo().apply {
        activityInfo = ActivityInfo().apply {
            packageName = component.packageName
            name = component.className
            applicationInfo = ApplicationInfo().apply { packageName = component.packageName }
            exported = true
        }
    }
}
