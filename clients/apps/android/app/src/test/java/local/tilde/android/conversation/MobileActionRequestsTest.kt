package local.tilde.android.conversation

import kotlinx.coroutines.runBlocking
import local.tilde.android.core.CoreApi
import local.tilde.android.core.CoreError
import local.tilde.android.core.SessionLease
import local.tilde.android.phone.MobileActionResult
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class MobileActionRequestsTest {
    @get:Rule val files = TemporaryFolder()
    private val lease = SessionLease("https://host.example", "core-1", 1, "session-1")
    private val target = MobileActionTarget(lease, GROUP, CHAT)
    private val operation = MobileOperation.CalendarEvent("Lunch", 2_000_000_000_000, 2_000_003_600_000)
    private val pending = AgentRequest("cap-mobile", AgentRequestStatus.PENDING, null, 2_000_000_000_000,
        1, "msg_test_1", AgentRequest.MobileAction(operation, canRun = true, claimedHere = false))
    private val claimed = pending.copy(action = AgentRequest.MobileAction(operation, canRun = true, claimedHere = true))

    private fun coordinator(engine: CoreApi) = MobileActionRequests(engine,
        MobileActionReceipts(File(files.root, "receipts.json"))) { 1_999_999_000_000 }

    @Test fun `an acknowledged claim can write once and a transport failure retries only its saved receipt`() = runBlocking {
        val core = MobileCore(claimed)
        val first = coordinator(core).run(target, pending, { true }) { action ->
            assertEquals(operation, action)
            assertTrue(core.calls.isEmpty())
            MobileActionPreparation.Ready {
                assertEquals("agentRequests.claimMobileAction", core.calls.single().first)
                MobileActionResult("created", "42")
            }
        }
        assertEquals(MobileActionDispatch.SYNC_PENDING, first)

        core.failComplete = false
        val retried = coordinator(core).run(target, claimed, { true }) { error("Must only send the saved receipt") }
        assertEquals(MobileActionDispatch.SETTLED, retried)
        assertEquals(listOf("agentRequests.claimMobileAction", "agentRequests.completeMobileAction",
            "agentRequests.completeMobileAction"), core.calls.map { it.first })
        for ((_, params) in core.calls.takeLast(2)) {
            assertEquals("created", params.getString("outcome"))
            assertEquals("42", params.getString("itemId"))
            assertEquals(lease, SessionLease.from(params.getJSONObject("session")))
        }
    }

    @Test fun `a reconnect without a saved receipt reports unknown even when the claim belongs to this sign in`() = runBlocking {
        val core = MobileCore(claimed, execute = false).apply { failComplete = false }
        val result = coordinator(core).run(target, pending, { true }) {
            MobileActionPreparation.Ready { error("A recovered claim cannot write again") }
        }
        assertEquals(MobileActionDispatch.SETTLED, result)
        assertEquals("unknown", core.calls.last().second.getString("outcome"))
    }

    @Test fun `a new sign in cannot claim after a permission prompt opened by an old one`() = runBlocking {
        val core = MobileCore(claimed)
        var sameSignIn = true
        val result = coordinator(core).run(target, pending, { sameSignIn }) {
            sameSignIn = false
            MobileActionPreparation.Ready { error("Consent cannot cross sign ins") }
        }
        assertEquals(MobileActionDispatch.UNAVAILABLE, result)
        assertTrue(core.calls.isEmpty())
    }

    private class MobileCore(private val claimed: AgentRequest, private val execute: Boolean = true) : CoreApi by FakeChatViewCore() {
        val calls = mutableListOf<Pair<String, JSONObject>>()
        var failComplete = true

        override suspend fun call(name: String, params: JSONObject): Any? {
            calls += name to params
            return when (name) {
                "agentRequests.claimMobileAction" -> JSONObject().put("request", claimed.json()).put("execute", execute)
                "agentRequests.completeMobileAction" -> {
                    if (failComplete) throw CoreError("network", "Network unavailable")
                    null
                }
                else -> error("Unexpected core call: $name")
            }
        }
    }
}
