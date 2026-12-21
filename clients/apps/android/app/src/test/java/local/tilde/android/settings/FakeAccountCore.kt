package local.tilde.android.settings

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map
import org.json.JSONArray
import org.json.JSONObject
import local.tilde.android.core.CoreApi
import local.tilde.android.core.CoreBytes
import local.tilde.android.core.CoreError
import local.tilde.android.core.TopicValue
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The client core's account topics and calls, as far as the settings read and change them: `profile`, the Group's
 * `taskLabels` policy, `accountSessions`, and a workspace's `devices`, `voice`, and `models`. A saved change shows in the topic as
 * the core's would. [fail] makes a call fail with its error, [hold] makes it wait until completed. What the core does
 * with the server (the requests, paging, which sessions are open) is the core's and is tested there.
 */
internal class FakeAccountCore : CoreApi {
    /** Each call, as `name params`. */
    val calls = CopyOnWriteArrayList<Pair<String, JSONObject>>()
    val subscribed = CopyOnWriteArrayList<JSONObject>()
    val fail = ConcurrentHashMap<String, CoreError>()
    /** Refuses one call by what it asks, before [fail] is looked at. */
    @Volatile var refuse: (name: String, params: JSONObject) -> CoreError? = { _, _ -> null }
    val hold = ConcurrentHashMap<String, CompletableDeferred<Unit>>()

    val profile = MutableStateFlow<JSONObject?>(profile())
    val policy = MutableStateFlow("ask")
    val sessions = MutableStateFlow(listOf(session("ses-this", current = true), session("ses-other", label = "Web on Android")))
    val devices = MutableStateFlow(listOf(device()))
    val keys = MutableStateFlow(listOf(JSONObject().put("key_id", "gak_test").put("name", "Kitchen (dev_test_1)")))
    val providers = MutableStateFlow(
        listOf(
            JSONObject()
                .put("id", "profile-custom")
                .put("credential_kind", "provider_api_key")
                .put("source", "custom")
                .put("name", "api.example.test")
                .put("models", JSONArray(listOf("custom-model")))
                .put("max_tokens", 64_000)
                .put("context_tokens", 200_000)
                .put("reasoning_effort", "high")
                .put("images", true)
                .put("key_hint", "***saved")
                .put("servable", JSONArray().put(JSONObject().put("model", "custom-model").put("request", "custom-model")))
                .put("default_header_names", JSONArray(listOf("X-Custom")))
                .put("disabled", false)
                .put("status", "active")
                .put("version", "v1")
        )
    )
    private val modelSources = JSONObject()
        .put("openai", JSONObject().put("kind", "api_key").put("name", "OpenAI")
            .put("base_url", "https://openai.example.test/v1").put("protocols", JSONArray(listOf("responses"))))
        .put("codex", JSONObject().put("kind", "subscription").put("name", "ChatGPT"))
        .put("custom", JSONObject().put("kind", "api_key").put("name", "Custom").put("endpoint_required", true))
    private val modelPresets = JSONArray()
        .put(JSONObject().put("id", "openai").put("group", "labs").put("brand", "openai")
            .put("keySource", "openai").put("subscriptionSource", "codex"))
        .put(JSONObject().put("id", "ollama").put("group", "local").put("brand", "ollama")
            .put("name", "Ollama").put("keySource", "custom").put("baseUrl", true).put("keyOptional", true)
            .put("discover", JSONObject().put("protocol", "chat_completions").put("placeholder", "https://ollama.example.test/v1")))
        .put(JSONObject().put("id", "custom").put("group", "local").put("brand", "custom")
            .put("keySource", "custom").put("baseUrl", true).put("keyOptional", true)
            .put("discover", JSONObject().put("placeholder", "https://api.example.test/v1")))

    fun profile(id: String = "usr_test_a", name: String? = "Ada", avatar: String? = null): JSONObject = JSONObject().put("id", id)
        .put("email", "ada@example.test").put("name", name ?: JSONObject.NULL).put("avatar_id", avatar ?: JSONObject.NULL)

    fun session(id: String, label: String? = null, current: Boolean = false): JSONObject = JSONObject().put("id", id)
        .put("deviceLabel", label ?: JSONObject.NULL).put("current", current)

    fun device(id: String = "dev_test_1", status: String = "connected", allows: Boolean = false): JSONObject =
        JSONObject().put("device_id", id).put("name", "Kitchen").put("status", status).put("allows_operations", allows)
            .put("system_info", JSONObject().put("client_source", "t-circle"))

    fun called(name: String) = calls.filter { it.first == name }.map { it.second }

    override suspend fun call(name: String, params: JSONObject): Any? {
        calls += name to params
        hold[name]?.await()
        refuse(name, params)?.let { throw it }
        fail[name]?.let { throw it }
        return when (name) {
            "profile.update" -> profile.value!!.put("name", params.getString("name")).also { profile.value = JSONObject(it.toString()) }
            "profile.uploadAvatar" -> profile.value!!.put("avatar_id", "av-${calls.size}").also { profile.value = JSONObject(it.toString()) }
            "profile.removeAvatar" -> profile.value!!.put("avatar_id", JSONObject.NULL).also { profile.value = JSONObject(it.toString()) }
            "taskLabels.setPolicy" -> null.also { policy.value = params.getString("policy") }
            "accountSessions.revoke" -> null.also { sessions.value = sessions.value.filterNot { it.getString("id") == params.getString("id") } }
            "accountSessions.revokeOthers" -> sessions.value.count { !it.getBoolean("current") }
                .also { sessions.value = sessions.value.filter { it.getBoolean("current") } }
            "files.read" -> JSONObject().put("bytes", CoreBytes.json(byteArrayOf(1, 2, 3))).put("type", "image/png")
            "devices.get" -> devices.value.firstOrNull { it.getString("device_id") == params.getString("device") }
            "devices.setAccess" -> params.getBoolean("allow").also { allow ->
                devices.value = devices.value.map {
                    if (it.getString("device_id") == params.getString("device")) JSONObject(it.toString()).put("allows_operations", allow) else it
                }
            }
            "devices.remove" -> null.also { devices.value = devices.value.filterNot { it.getString("device_id") == params.getString("device") } }
            "voice.deleteKey" -> null.also { keys.value = keys.value.filterNot { it.getString("key_id") == params.getString("key") } }
            "billing.modelUsage" -> JSONObject().put("window_days", 30).put("truncated", false)
                .put("data", JSONArray()
                    .put(JSONObject().put("provider", "deepseek").put("model", "deepseek-v4-flash")
                        .put("input_tokens", 1250L).put("output_tokens", 48L))
                    .put(JSONObject().put("provider", "openai").put("model", "gpt-5")
                        .put("input_tokens", 700L).put("output_tokens", 300L))
                    .put(JSONObject().put("provider", "deepseek").put("model", "deepseek-v4-pro")
                        .put("input_tokens", 840L).put("output_tokens", 44L)))
            "models.refresh" -> null
            "models.createProfile" -> JSONObject()
                .put("id", "profile-${calls.size}")
                .put("credential_kind", "provider_api_key")
                .put("source", params.optString("source", "custom"))
                .put("name", params.optString("name", params.optString("base_url")))
                .put("models", JSONArray(listOf("custom-model")))
                .put("disabled", false)
                .put("status", "active")
                .put("version", "v1")
                .also { created -> providers.value = providers.value + created }
            "models.updateProfile" -> null.also {
                updateModelProfile(params.getString("profile")) { row ->
                    for (field in listOf("name", "disabled")) {
                        if (params.has(field)) row.put(field, params.get(field))
                    }
                    if (params.has("api_key")) row.put("key_hint", "***replaced")
                }
            }
            "models.offer" -> null.also {
                updateModelProfile(params.getString("profile")) { row ->
                    val disabled = modelIds(row.optJSONArray("disabled_models")).toMutableSet()
                    val offered = modelIds(params.getJSONArray("models"))
                    if (params.getBoolean("on")) disabled.removeAll(offered) else disabled.addAll(offered)
                    row.put("disabled_models", JSONArray(disabled.toList()))
                }
            }
            "models.deleteProfile" -> null.also {
                providers.value = providers.value.filterNot { it.getString("id") == params.getString("profile") }
            }
            else -> null
        }
    }

    override fun <T> subscribe(topic: JSONObject, read: (Any?) -> T): Flow<TopicValue<T>> {
        subscribed += topic
        val values: Flow<JSONObject?> = when (topic.getString("topic")) {
            "profile" -> profile.map { value -> JSONObject().put("status", if (value == null) "loading" else "ready").put("profile", value ?: JSONObject.NULL) }
            "taskLabels" -> policy.map { JSONObject().put("loading", false).put("error", false)
                .put("catalog", JSONObject().put("approval_policy", it).put("labels", JSONArray())) }
            "accountSessions" -> sessions.map { JSONObject().put("status", "ready").put("sessions", JSONArray(it)) }
            "devices" -> devices.map { JSONObject().put("workspace", topic.optString("prefer")).put("loading", false)
                .put("failed", false).put("devices", JSONArray(it)) }
            "voice" -> keys.map { JSONObject().put("workspace", topic.optString("prefer")).put("keys", JSONArray(it)) }
            "models" -> providers.map {
                JSONObject()
                    .put("workspace", topic.optString("prefer"))
                    .put("catalog", JSONObject().put("sources", modelSources).put("models", JSONArray()))
                    .put("presets", modelPresets)
                    .put("profiles", JSONArray(it))
                    .put("models", JSONArray().put(JSONObject().put("id", "custom-model").put("name", "Custom Model")))
                    .put("error", false)
            }
            else -> MutableStateFlow(null)
        }
        return values.map { TopicValue.Value(read(it)) }
    }

    private fun updateModelProfile(id: String, update: (JSONObject) -> Unit) {
        providers.value = providers.value.map { profile ->
            if (profile.getString("id") == id) JSONObject(profile.toString()).also(update) else profile
        }
    }

    private fun modelIds(ids: JSONArray?) = List(ids?.length() ?: 0) { ids!!.getString(it) }
}
