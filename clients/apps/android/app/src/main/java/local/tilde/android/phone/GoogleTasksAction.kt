package local.tilde.android.phone

import android.app.Activity
import android.app.PendingIntent
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResult
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts.StartIntentSenderForResult
import com.google.android.gms.auth.api.identity.AuthorizationClient
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Scope
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import local.tilde.android.media.MediaHttpException
import local.tilde.android.media.consume
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.ConnectException
import java.net.UnknownHostException
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume

private const val GOOGLE_TASKS_SCOPE = "https://www.googleapis.com/auth/tasks"

internal sealed interface GoogleTasksPreparation {
    class Ready(private val createTask: suspend (String, String?) -> MobileActionResult) : GoogleTasksPreparation {
        suspend fun create(title: String, due: String?): MobileActionResult = createTask(title, due)
    }

    data class NotReady(val result: MobileActionResult) : GoogleTasksPreparation
}

/** Register during activity creation. The caller obtains consent before claiming the write. */
internal class GoogleTasksAction(
    activity: ComponentActivity,
    client: () -> AuthorizationClient = { Identity.getAuthorizationClient(activity) },
    private val api: GoogleTasksApi = GoogleTasksApi(),
    registry: ActivityResultRegistry = activity.activityResultRegistry,
) {
    private val authorizationClient by lazy(client)
    private var pendingConsent: CompletableDeferred<ActivityResult>? = null
    private val launcher = activity.registerForActivityResult(StartIntentSenderForResult(), registry) { result ->
        val waiting = pendingConsent
        pendingConsent = null
        waiting?.complete(result)
    }

    suspend fun prepare(): GoogleTasksPreparation = withContext(Dispatchers.Main.immediate) {
        try {
            authorize()
        } catch (_: SecurityException) {
            notReady("unavailable")
        } catch (_: IllegalStateException) {
            notReady("unavailable")
        }
    }

    private suspend fun authorize(): GoogleTasksPreparation {
        if (pendingConsent != null) return notReady("unavailable")
        val request = AuthorizationRequest.builder().setRequestedScopes(listOf(Scope(GOOGLE_TASKS_SCOPE))).build()
        val initial = suspendCancellableCoroutine<AuthorizationResult?> { continuation ->
            authorizationClient.authorize(request).addOnCompleteListener(Executor(Runnable::run)) { task ->
                continuation.resume(if (task.isSuccessful) task.result else null)
            }
        } ?: return notReady("unavailable")

        val needsConsent = initial.hasResolution()
        val authorization = if (needsConsent) {
            val intent = initial.pendingIntent ?: return notReady("unavailable")
            val consent = showConsent(intent) ?: return notReady("unavailable")
            val data = consent.data
            if (data?.hasExtra(StartIntentSenderForResult.EXTRA_SEND_INTENT_EXCEPTION) == true) {
                return notReady("unavailable")
            }
            if (consent.resultCode == Activity.RESULT_CANCELED && data == null) return notReady("declined")
            val granted = try {
                authorizationClient.getAuthorizationResultFromIntent(data)
            } catch (failure: ApiException) {
                return notReady(if (failure.statusCode == CommonStatusCodes.CANCELED) "declined" else "unavailable")
            }
            if (consent.resultCode != Activity.RESULT_OK || granted.hasResolution()) return notReady("unavailable")
            granted
        } else {
            initial
        }

        if (GOOGLE_TASKS_SCOPE !in authorization.grantedScopes) {
            return notReady(if (needsConsent) "declined" else "unavailable")
        }
        val token = authorization.accessToken?.takeIf { it.isNotBlank() } ?: return notReady("unavailable")
        return GoogleTasksPreparation.Ready { title, due -> api.create(token, title, due) }
    }

    private suspend fun showConsent(intent: PendingIntent): ActivityResult? {
        if (pendingConsent != null) return null
        val waiting = CompletableDeferred<ActivityResult>()
        pendingConsent = waiting
        var launched = false
        try {
            launcher.launch(IntentSenderRequest.Builder(intent.intentSender).build())
            launched = true
            return waiting.await()
        } finally {
            // Keep a launched slot until its result returns, even if the caller was cancelled.
            if (!launched) pendingConsent = null
        }
    }

    private fun notReady(outcome: String) = GoogleTasksPreparation.NotReady(MobileActionResult(outcome))
}

internal class GoogleTasksApi(baseUrl: HttpUrl = "https://tasks.googleapis.com".toHttpUrl()) {
    private val endpoint = baseUrl.newBuilder()
        .addPathSegments("tasks/v1/lists/@default/tasks")
        .addQueryParameter("fields", "id")
        .build()
    private val http = OkHttpClient.Builder()
        .callTimeout(20, TimeUnit.SECONDS)
        .retryOnConnectionFailure(false)
        .followRedirects(false)
        .build()

    suspend fun create(token: String, title: String, due: String?): MobileActionResult {
        val task = JSONObject().put("title", title)
        if (due != null) task.put("due", "${due}T00:00:00Z")
        val payload = task.toString().toByteArray(Charsets.UTF_8)
        val body = object : RequestBody() {
            override fun contentType() = "application/json; charset=utf-8".toMediaType()
            override fun contentLength() = payload.size.toLong()

            // OkHttp can follow some HTTP responses without a connection retry.
            override fun isOneShot() = true

            override fun writeTo(sink: BufferedSink) {
                sink.write(payload)
            }
        }
        val request = Request.Builder().url(endpoint).header("Authorization", "Bearer $token").post(body).build()
        return try {
            http.newCall(request).consume { response ->
                val itemId = JSONObject(response.peekBody(4_096).string()).opt("id") as? String
                if (itemId.isNullOrBlank()) MobileActionResult("unknown") else MobileActionResult("created", itemId)
            }
        } catch (failure: MediaHttpException) {
            val outcome = when (failure.status) {
                400, 401, 403, 404, 429 -> "unavailable"
                else -> "unknown"
            }
            MobileActionResult(outcome)
        } catch (_: UnknownHostException) {
            MobileActionResult("unavailable")
        } catch (_: ConnectException) {
            MobileActionResult("unavailable")
        } catch (_: IOException) {
            MobileActionResult("unknown")
        } catch (_: JSONException) {
            MobileActionResult("unknown")
        }
    }
}
