package local.tilde.android.pet

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PetMotionTest {
    @Test fun `pet tilts as it listens and opens its mouth while speaking`() {
        assertTrue(petFrame(PetPose.LISTENING, 0).turn < 0)
        assertTrue(petFrame(PetPose.LISTENING, 1_100).turn > 0)
        assertEquals(PetPicture.MOUTH, petFrame(PetPose.SPEAKING, 0).picture)
        assertEquals(PetPicture.REST, petFrame(PetPose.SPEAKING, 150).picture)
    }

    @Test fun `a long reply wait runs through the desktop jogging frames`() {
        assertEquals(PetPicture.THINK, petFrame(PetPose.THINKING, 29_999).picture)
        val frames = List(8) { petFrame(PetPose.THINKING, 30_000L + it * 120) }
        assertTrue(frames.all { it.picture == PetPicture.JOG })
        assertEquals((0..7).toList(), frames.map { it.cell })
        assertEquals(frames.first(), petFrame(PetPose.THINKING, 30_960))
    }

    @Test fun `reduced motion keeps each expression and schedules no animation`() {
        val thinking = petFrame(PetPose.THINKING, 35_000, animated = false)
        assertEquals(PetPicture.THINK, thinking.picture)
        assertEquals(0f, thinking.lift)
        assertNull(thinking.afterMillis)
    }
}
