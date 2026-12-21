package local.tilde.android.conversation

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import local.tilde.android.core.CoreApi
import local.tilde.android.core.CoreError
import local.tilde.android.core.SessionLease
import local.tilde.android.phone.MobileActionResult
import org.json.JSONArray
import org.json.JSONObject
import kotlin.coroutines.coroutineContext

internal data class MobileActionTarget(val lease: SessionLease, val group: String, val conversation: String) {
    fun params(request: String): JSONObject = JSONObject().put("group", group).put("conversation", conversation)
        .put("request", request).put("session", lease.toJson())

    fun receiptKey(request: String): String = JSONArray(listOf(lease.audience, lease.sessionId, group, conversation, request)).toString()
}

internal sealed interface MobileActionPreparation {
    data class Ready(val execute: suspend (isCurrent: () -> Boolean) -> MobileActionResult) : MobileActionPreparation
    data object Declined : MobileActionPreparation
    data object Unavailable : MobileActionPreparation
}

internal enum class MobileActionDispatch { SETTLED, SYNC_PENDING, UNAVAILABLE, BUSY }

/** A device operation starts only on the response that newly reserved it. A saved receipt can travel again. */
internal class MobileActionRequests(
    private val core: CoreApi,
    private val receipts: MobileActionReceipts,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val running = Mutex()

    suspend fun run(
        target: MobileActionTarget,
        request: AgentRequest,
        isCurrent: () -> Boolean,
        prepare: suspend (MobileOperation) -> MobileActionPreparation,
    ): MobileActionDispatch {
        if (!running.tryLock()) return MobileActionDispatch.BUSY
        try {
            return dispatch(target, request, isCurrent, prepare)
        } catch (_: CoreError) {
            return MobileActionDispatch.UNAVAILABLE
        } finally {
            running.unlock()
        }
    }

    private suspend fun dispatch(
        target: MobileActionTarget,
        request: AgentRequest,
        isCurrent: () -> Boolean,
        prepare: suspend (MobileOperation) -> MobileActionPreparation,
    ): MobileActionDispatch {
        val action = request.action as? AgentRequest.MobileAction ?: return MobileActionDispatch.UNAVAILABLE
        if ((!action.canRun && !action.claimedHere) || !isCurrent() || !request.isOpen(now())) return MobileActionDispatch.UNAVAILABLE
        val key = target.receiptKey(request.id)
        val saved = withContext(Dispatchers.IO) { receipts.find(key, now()) }
        if (!isCurrent()) return MobileActionDispatch.UNAVAILABLE
        if (saved != null || action.claimedHere) {
            return complete(target, request.id, saved ?: MobileActionResult("unknown"), isCurrent)
        }

        val prepared = prepare(action.operation)
        if (!isCurrent() || !request.isOpen(now())) return MobileActionDispatch.UNAVAILABLE
        if (prepared is MobileActionPreparation.Declined) {
            core.call("agentRequests.decline", target.params(request.id))
            return MobileActionDispatch.SETTLED
        }
        if (prepared !is MobileActionPreparation.Ready) return MobileActionDispatch.UNAVAILABLE

        val response = core.call("agentRequests.claimMobileAction", target.params(request.id)) as? JSONObject
        val claimed = AgentRequest.parse(response?.optJSONObject("request"))
        val mobile = claimed?.action as? AgentRequest.MobileAction
        val execute = response?.opt("execute") as? Boolean ?: return MobileActionDispatch.UNAVAILABLE
        if (!isCurrent() || claimed?.id != request.id || mobile?.claimedHere != true) return MobileActionDispatch.UNAVAILABLE
        if (claimed.status != AgentRequestStatus.PENDING) return MobileActionDispatch.SETTLED

        coroutineContext.ensureActive()
        val result = withContext(NonCancellable) {
            // Pair a started device operation with saving its response, even if the activity closes during the call.
            val outcome = when {
                !execute -> MobileActionResult("unknown")
                !claimed.isOpen(now()) || mobile.operation != action.operation -> MobileActionResult("unavailable")
                else -> prepared.execute(isCurrent).validated()
            }
            withContext(Dispatchers.IO) { receipts.save(key, outcome, now()) }
            outcome
        }
        return complete(target, request.id, result, isCurrent)
    }

    private suspend fun complete(
        target: MobileActionTarget,
        request: String,
        result: MobileActionResult,
        isCurrent: () -> Boolean,
    ): MobileActionDispatch {
        if (!isCurrent()) return MobileActionDispatch.SYNC_PENDING
        val params = target.params(request).put("outcome", result.outcome)
        result.itemId?.let { params.put("itemId", it) }
        try {
            core.call("agentRequests.completeMobileAction", params)
        } catch (_: CoreError) {
            return MobileActionDispatch.SYNC_PENDING
        }
        withContext(NonCancellable + Dispatchers.IO) { receipts.remove(target.receiptKey(request), now()) }
        return MobileActionDispatch.SETTLED
    }

    private fun MobileActionResult.validated(): MobileActionResult = when (outcome) {
        "created" -> if (itemId.isNullOrBlank() || itemId.length > 512) MobileActionResult("unknown") else this
        "opened", "declined", "unavailable", "unknown" -> MobileActionResult(outcome)
        else -> MobileActionResult("unknown")
    }
}

internal fun AgentRequest.isOpen(now: Long): Boolean =
    status == AgentRequestStatus.PENDING && (expiresAt == null || now < expiresAt)
