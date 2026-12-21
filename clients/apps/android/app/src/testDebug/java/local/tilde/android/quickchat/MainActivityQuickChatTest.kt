package local.tilde.android.quickchat

import android.Manifest
import android.view.View
import android.widget.EditText
import androidx.lifecycle.Lifecycle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import local.tilde.android.MainActivity
import local.tilde.android.R
import local.tilde.android.auth.Account
import local.tilde.android.auth.AuthGraph
import local.tilde.android.auth.AuthState
import local.tilde.android.auth.MemorySessions
import local.tilde.android.auth.Session
import local.tilde.android.auth.SessionToken
import local.tilde.android.auth.TestAuthRepository
import local.tilde.android.auth.TestSessionCore
import local.tilde.android.auth.awaitState
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class MainActivityQuickChatTest {
    @Test fun `shortcut focuses the composer when the kept account is confirmed`() {
        val sessions = MemorySessions().apply {
            value = Session(SessionToken("test-token"), 1_800_003_600L, "session-alice",
                Account("alice", "alice@example.test", null, "active"))
        }
        val core = TestSessionCore(sessions).apply {
            phase = "initializing"
            kept = "alice"
        }
        val auth = TestAuthRepository(sessions, core = core)
        AuthGraph.install(auth, CoroutineScope(SupervisorJob() + Dispatchers.Unconfined))
        runBlocking {
            auth.start()
            auth.awaitState<AuthState.Connecting>()
            auth.conversationScope.first { it != null }
        }

        val app = RuntimeEnvironment.getApplication()
        shadowOf(app).grantPermissions(Manifest.permission.BLUETOOTH_SCAN)
        Robolectric.buildActivity(MainActivity::class.java, quickChatIntent(app)).use { controller ->
            val activity = controller.setup().windowFocusChanged(true).get()
            ShadowLooper.idleMainLooper()
            assertTrue(activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
            val composer = activity.findViewById<View>(R.id.tilde_composer)
            assertFalse(composer.findFocus() is EditText)

            core.phase = null
            core.changed()
            runBlocking { auth.awaitState<AuthState.Connected>() }
            ShadowLooper.idleMainLooper()
            assertTrue("the Quick Chat composer should receive keyboard focus", composer.findFocus() is EditText)
        }
    }
}
