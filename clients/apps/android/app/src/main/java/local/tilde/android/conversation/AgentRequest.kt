package local.tilde.android.conversation

import org.json.JSONObject
import local.tilde.android.auth.ConversationScope

/**
 * An Agent's request to the person in a conversation, as the client core's `agentRequests` topic reads it (a
 * Capability Request). The server owns its status and outcome: the first ending wins, and every device shows it.
 * An account is connected by its provider's callback. A mobile alarm is set by the Android sign-in that claims it.
 */
data class AgentRequest(
    val id: String,
    val status: AgentRequestStatus,
    /** How a completed request ended. */
    val outcome: AgentRequestOutcome?,
    /** Unix milliseconds; null for no deadline. */
    val expiresAt: Long?,
    val createdAt: Long?,
    /** The person's message the Agent's turn served: the card sits under the reply to it. */
    val sourceMessageId: String?,
    val action: Action,
) {
    sealed interface Action

    data class AuthorizeAccount(
        val provider: String,
        val reason: String,
        val authorizationUrl: String?,
        val account: String?,
    ) : Action

    data class Alarm(val triggerAt: Long, val label: String, val canSet: Boolean, val claimedHere: Boolean,
                     val autoRun: Boolean = false) : Action

    data class MobileAction(val operation: MobileOperation, val canRun: Boolean, val claimedHere: Boolean,
                            val autoRun: Boolean = false) : Action

    /** The core's own JSON of the request, read back by [parse]. */
    fun json(): JSONObject = JSONObject().put("id", id).put("status", status.wire)
        .apply {
            outcome?.let { put("outcome", it.wire) }
            expiresAt?.let { put("expiresAt", it) }
            createdAt?.let { put("createdAt", it) }
            sourceMessageId?.let { put("sourceMessageId", it) }
            when (val value = action) {
                is AuthorizeAccount -> {
                    put("type", OAUTH)
                    put("oauth", JSONObject().put("provider", value.provider).put("reason", value.reason).apply {
                        value.authorizationUrl?.let { put("authorizationUrl", it) }
                        value.account?.let { put("account", it) }
                    })
                }
                is Alarm -> {
                    put("type", MOBILE_ALARM)
                    put("alarm", JSONObject().put("triggerAt", value.triggerAt).put("label", value.label)
                        .put("canSet", value.canSet).put("claimedHere", value.claimedHere).put("autoRun", value.autoRun))
                }
                is MobileAction -> {
                    put("type", MOBILE_ACTION)
                    put("mobile", value.operation.json().put("canRun", value.canRun)
                        .put("claimedHere", value.claimedHere).put("autoRun", value.autoRun))
                }
            }
        }

    companion object {
        private const val OAUTH = "oauth_authorization"
        private const val MOBILE_ALARM = "mobile_alarm"
        private const val MOBILE_ACTION = "mobile_action"

        /** Null for a request the app draws no card for. */
        fun parse(json: JSONObject?): AgentRequest? {
            json ?: return null
            val action = when (json.optString("type")) {
                OAUTH -> {
                    val oauth = json.optJSONObject("oauth") ?: return null
                    AuthorizeAccount(
                        provider = oauth.string("provider") ?: return null,
                        reason = oauth.optString("reason"),
                        authorizationUrl = oauth.string("authorizationUrl")?.takeIf { it.startsWith("https://") },
                        account = oauth.string("account"),
                    )
                }
                MOBILE_ALARM -> {
                    val alarm = json.optJSONObject("alarm") ?: return null
                    Alarm(
                        triggerAt = alarm.optLongOrNull("triggerAt")?.takeIf { it > 0 } ?: return null,
                        label = alarm.optString("label"),
                        canSet = alarm.optBoolean("canSet"),
                        claimedHere = alarm.optBoolean("claimedHere"),
                        autoRun = alarm.opt("autoRun") == true,
                    )
                }
                MOBILE_ACTION -> {
                    val mobile = json.optJSONObject("mobile") ?: return null
                    MobileAction(
                        operation = MobileOperation.parse(mobile) ?: return null,
                        canRun = mobile.opt("canRun") == true,
                        claimedHere = mobile.opt("claimedHere") == true,
                        autoRun = mobile.opt("autoRun") == true,
                    )
                }
                else -> return null
            }
            return AgentRequest(
                id = json.string("id") ?: return null,
                status = AgentRequestStatus.entries.firstOrNull { it.wire == json.optString("status") } ?: return null,
                outcome = AgentRequestOutcome.entries.firstOrNull { it.wire == json.optString("outcome") },
                expiresAt = json.optLongOrNull("expiresAt"),
                createdAt = json.optLongOrNull("createdAt"),
                sourceMessageId = json.string("sourceMessageId"),
                action = action,
            )
        }

        /** The requests of the core's `agentRequests` value, newest first as it gives them. */
        fun list(value: Any?): List<AgentRequest> {
            val requests = (value as? JSONObject)?.optJSONArray("requests") ?: return emptyList()
            return (0 until requests.length()).mapNotNull { parse(requests.optJSONObject(it)) }
        }
    }
}

/** The requests of one conversation, tied to the scope they were read for like [ConversationState]. */
data class AgentRequests(
    internal val scope: ConversationScope? = null,
    val conversationId: String? = null,
    val requests: List<AgentRequest> = emptyList(),
)

enum class AgentRequestStatus(val wire: String) {
    PENDING("pending"),
    COMPLETED("completed"),
    /** Its deadline passed with no decision. */
    EXPIRED("expired"),
    /** The Agent withdrew it. */
    CANCELLED("cancelled"),
    FAILED("failed"),
}

enum class AgentRequestOutcome(val wire: String) {
    CONNECTED("connected"),
    DECLINED("declined"),
    SCHEDULED("scheduled"),
    CLOCK_HANDOFF("clock_handoff"),
    CREATED("created"),
    OPENED("opened"),
    UNAVAILABLE("unavailable"),
    UNKNOWN("unknown"),
}
