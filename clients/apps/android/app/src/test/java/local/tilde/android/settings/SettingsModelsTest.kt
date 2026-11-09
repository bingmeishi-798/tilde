package local.tilde.android.settings

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// All identifiers and names below are invented test data.
class SettingsModelsTest {
    private fun device(clientSource: String?) =
        HomeDevice("dev_test", "Test", online = true, clientSource = clientSource, disconnectedAt = null)

    @Test fun `every Tilde firmware board is a Tilde device`() {
        listOf("t-circle", "m5stack-sticks3", "waveshare-amoled-1-32", "esp32-devkit").forEach {
            assertTrue(it, device(it).isTildeDevice)
        }
    }

    @Test fun `computers and unknown sources are not Tilde devices`() {
        listOf("tilde_dev", "tilde_staging", "tilde", "connector", "some-future-board", null).forEach {
            assertFalse(it ?: "null", device(it).isTildeDevice)
        }
    }
}
