package local.tilde.android.phone

import android.app.Activity
import android.app.Application
import android.app.PendingIntent
import android.content.Intent
import android.content.IntentSender
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResult
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts.StartIntentSenderForResult
import androidx.core.app.ActivityOptionsCompat
import com.google.android.gms.auth.api.identity.AuthorizationClient
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.net.InetSocketAddress
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CopyOnWriteArrayList

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
class GoogleTasksActionTest {
    @Before fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After fun tearDown() = Dispatchers.resetMain()

    @Test fun grantingAccessPreparesOneWriteToTheDefaultList() = runBlocking<Unit> {
        Provider().use { provider ->
            provider.replies += Reply(200, """{"id":"google-task-id"}""")
            val consent = Consent(ActivityResult(Activity.RESULT_OK, Intent()))
            val ready = prepare(provider.api, consent) as GoogleTasksPreparation.Ready
            assertEquals(1, consent.launches)
            assertEquals(0, provider.requests.size)

            assertEquals(MobileActionResult("created", "google-task-id"), ready.create("Get \"milk\"", "2026-12-04"))
            val request = provider.requests.single()
            assertEquals("POST", request.method)
            assertEquals("/tasks/v1/lists/@default/tasks?fields=id", request.path)
            assertEquals("Bearer test-access-token", request.bearer)
            assertEquals("Get \"milk\"", request.body.getString("title"))
            assertEquals("2026-12-04T00:00:00Z", request.body.getString("due"))
        }
    }

    @Test fun closingTheGoogleConsentReturnsDeclinedWithoutWriting() = runBlocking<Unit> {
        Provider().use { provider ->
            val consent = Consent(ActivityResult(Activity.RESULT_CANCELED, null))

            assertEquals(GoogleTasksPreparation.NotReady(MobileActionResult("declined")), prepare(provider.api, consent))
            assertEquals(1, consent.launches)
            assertEquals(0, provider.requests.size)
        }
    }

    @Test fun failingToLaunchGoogleConsentReturnsUnavailableWithoutWriting() = runBlocking<Unit> {
        Provider().use { provider ->
            val failure = Intent(StartIntentSenderForResult.ACTION_INTENT_SENDER_REQUEST)
                .putExtra(StartIntentSenderForResult.EXTRA_SEND_INTENT_EXCEPTION, IntentSender.SendIntentException())
            val consent = Consent(ActivityResult(Activity.RESULT_CANCELED, failure))

            assertEquals(GoogleTasksPreparation.NotReady(MobileActionResult("unavailable")), prepare(provider.api, consent))
            assertEquals(0, provider.requests.size)
        }
    }

    @Test fun anAuthorizationRejectionIsUnavailableAndAnUnspecifiedDateIsOmitted() = runBlocking<Unit> {
        Provider().use { provider ->
            provider.replies += Reply(403)

            assertEquals(MobileActionResult("unavailable"), provider.api.create("test-access-token", "Get milk", null))
            assertFalse(provider.requests.single().body.has("due"))
        }
    }

    @Test fun aRetryInstructionDoesNotRepeatAnUncertainWrite() = runBlocking<Unit> {
        Provider().use { provider ->
            provider.replies += Reply(503, headers = mapOf("Retry-After" to "0"))
            provider.replies += Reply(200, """{"id":"duplicate"}""")

            assertEquals(MobileActionResult("unknown"), provider.api.create("test-access-token", "Get milk", null))
            assertEquals(1, provider.requests.size)
        }
    }

    @Test fun aRedirectCannotReceiveASecondRequest() = runBlocking<Unit> {
        Provider().use { provider ->
            provider.replies += Reply(303, headers = mapOf("Location" to "/second-destination"))
            provider.replies += Reply(200, """{"id":"unexpected"}""")

            assertEquals(MobileActionResult("unknown"), provider.api.create("test-access-token", "Get milk", null))
            assertEquals(1, provider.requests.size)
        }
    }

    @Test fun successWithoutAProviderIdCannotConfirmCreation() = runBlocking<Unit> {
        Provider().use { provider ->
            provider.replies += Reply(200, """{"id":17}""")

            assertEquals(MobileActionResult("unknown"), provider.api.create("test-access-token", "Get milk", null))
        }
    }

    @Test fun losingTheReplyAfterTheProviderReadsTheTaskIsUnknown() = runBlocking<Unit> {
        Provider().use { provider ->
            provider.replies += Reply(null)
            provider.replies += Reply(200, """{"id":"duplicate"}""")

            assertEquals(MobileActionResult("unknown"), provider.api.create("test-access-token", "Get milk", null))
            assertEquals(1, provider.requests.size)
        }
    }

    private suspend fun prepare(api: GoogleTasksApi, consent: Consent): GoogleTasksPreparation =
        Robolectric.buildActivity(ComponentActivity::class.java).use { controller ->
            controller.create()
            val activity = controller.get()
            val pending = PendingIntent.getActivity(activity, 0, Intent(activity, ComponentActivity::class.java),
                PendingIntent.FLAG_IMMUTABLE)
            val authorization = object : AuthorizationClient {
                override fun authorize(request: AuthorizationRequest): Task<AuthorizationResult> {
                    assertEquals(listOf("https://www.googleapis.com/auth/tasks"), request.requestedScopes.map { it.scopeUri })
                    assertFalse(request.isOfflineAccessRequested)
                    return Tasks.forResult(AuthorizationResult(null, null, null, emptyList(), null, pending))
                }

                override fun getAuthorizationResultFromIntent(data: Intent?): AuthorizationResult =
                    AuthorizationResult(null, "test-access-token", null, listOf("https://www.googleapis.com/auth/tasks"), null, null)

                override fun getApiKey(): Nothing = error("Unexpected Google API key lookup")
            }
            val action = GoogleTasksAction(activity, { authorization }, api, consent)
            controller.start().resume()
            action.prepare()
        }

    private class Consent(private val result: ActivityResult) : ActivityResultRegistry() {
        var launches = 0
            private set

        override fun <I, O> onLaunch(
            requestCode: Int,
            contract: ActivityResultContract<I, O>,
            input: I,
            options: ActivityOptionsCompat?,
        ) {
            launches++
            dispatchResult(requestCode, result.resultCode, result.data)
        }
    }

    private data class Reply(val status: Int?, val body: String = "{}", val headers: Map<String, String> = emptyMap())

    private data class Received(val method: String, val path: String, val bearer: String?, val body: JSONObject)

    private class Provider : AutoCloseable {
        val requests = CopyOnWriteArrayList<Received>()
        val replies = ConcurrentLinkedQueue<Reply>()
        private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            createContext("/") { exchange ->
                exchange.use {
                    val body = exchange.requestBody.bufferedReader().use { it.readText() }
                    requests += Received(exchange.requestMethod, exchange.requestURI.toString(),
                        exchange.requestHeaders.getFirst("Authorization"), JSONObject(body.ifEmpty { "{}" }))
                    val reply = checkNotNull(replies.poll())
                    val status = reply.status ?: return@createContext
                    for ((name, value) in reply.headers) exchange.responseHeaders.set(name, value)
                    val bytes = reply.body.toByteArray()
                    exchange.sendResponseHeaders(status, bytes.size.toLong())
                    exchange.responseBody.write(bytes)
                }
            }
            start()
        }
        val api = GoogleTasksApi("http://127.0.0.1:${server.address.port}".toHttpUrl())

        override fun close() = server.stop(0)
    }
}
