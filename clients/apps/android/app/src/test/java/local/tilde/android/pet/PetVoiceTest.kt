package local.tilde.android.pet

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PetVoiceTest {
    @Test fun `speech starts after sustained sound and ends after silence`() {
        val turn = PetSpeechTurn()
        assertEquals(PetSpeechTurn.Action.NONE, turn.frame(100, loud = true))
        assertEquals(PetSpeechTurn.Action.NONE, turn.frame(200, loud = false))
        assertEquals(PetSpeechTurn.Action.NONE, turn.frame(300, loud = true))
        assertEquals(PetSpeechTurn.Action.START, turn.frame(400, loud = true))
        assertEquals(PetSpeechTurn.Action.NONE, turn.frame(1199, loud = false))
        assertEquals(PetSpeechTurn.Action.FINISH, turn.frame(1200, loud = false))
    }

    @Test fun `a final reply speaks its remainder without repeating the streamed sentence`() {
        val reply = PetReplySpeech()
        assertEquals(listOf("价格是 2.5 元。"), reply.append("价格是 2.5 元。还可", finished = false))
        assertEquals(emptyList<String>(), reply.append("价格是 2.5 元。还可以", finished = false))
        assertEquals(listOf("还可以继续"), reply.append("价格是 2.5 元。还可以继续", finished = true))
    }

    @Test fun `silence and a single transient do not begin a speech turn`() {
        assertFalse(ByteArray(3200).isPetSpeech())
        val loud = ByteArray(3200) { if (it % 2 == 0) 0 else -8 }
        assertTrue(loud.isPetSpeech())
        val turn = PetSpeechTurn()
        repeat(5) { assertEquals(PetSpeechTurn.Action.NONE, turn.frame(it * 100L, loud = it == 1)) }
    }
}
