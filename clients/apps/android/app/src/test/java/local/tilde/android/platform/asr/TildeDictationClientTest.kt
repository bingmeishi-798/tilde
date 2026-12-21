package local.tilde.android.platform.asr

import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.junit.Assert.assertEquals
import org.junit.Test

class TildeDictationClientTest {
    @Test
    fun `release during handshake streams the buffered audio before asking for the final words`() {
        val server = DictationServer()
        val results = Results()
        val client = TildeDictationClient("wss://tilde.test/v1/tilde/dictation", "once&only", server)
        client.start(results)
        val pcm = byteArrayOf(5, 0, 6, 0)
        client.sendAudio(pcm, pcm.size)
        pcm.fill(0)
        client.finish()
        server.upgrade()

        assertEquals(listOf(byteArrayOf(5, 0, 6, 0).toByteString(), """{"type":"end"}"""), server.sent)
        assertEquals("once&only", server.request.url.queryParameter("ticket"))
        assertEquals(null, server.request.header("Authorization"))
        assertEquals(null, server.request.header("X-Api-Key"))

        server.message("""{"type":"partial","segment":1,"text":"world"}""")
        server.message("""{"type":"final","segment":0,"text":"Hello"}""")
        server.message("""{"type":"final","segment":1,"text":"world."}""")
        assertEquals(listOf("world", "Hello world", "Hello world."), results.partial)
        assertEquals(emptyList<String>(), results.final)
        server.message("""{"type":"done"}""")
        assertEquals(listOf("Hello world."), results.final)
        assertEquals(emptyList<AsrError>(), results.errors)
    }

    @Test
    fun `signing out during handshake discards audio recorded for that session`() {
        val server = DictationServer()
        val results = Results()
        var current = true
        val client = TildeDictationClient("wss://tilde.test/v1/tilde/dictation", "once", server) { current }
        client.start(results)
        client.sendAudio(byteArrayOf(5, 0), 2)
        current = false
        server.upgrade()

        assertEquals(emptyList<Any>(), server.sent)
        assertEquals(listOf(AsrError.UNAUTHORIZED), results.errors)
        assertEquals(emptyList<String>(), results.final)
    }

    private class Results : AsrStream.Listener {
        val partial = mutableListOf<String>()
        val final = mutableListOf<String>()
        val errors = mutableListOf<AsrError>()
        override fun onPartial(text: String) { partial += text }
        override fun onFinal(text: String) { final += text }
        override fun onError(error: AsrError) { errors += error }
    }

    private class DictationServer : WebSocket.Factory {
        lateinit var request: Request
        private lateinit var listener: WebSocketListener
        private lateinit var socket: WebSocket
        val sent = mutableListOf<Any>()

        override fun newWebSocket(request: Request, listener: WebSocketListener): WebSocket {
            this.request = request
            this.listener = listener
            socket = object : WebSocket {
                override fun request() = request
                override fun queueSize() = 0L
                override fun send(text: String) = sent.add(text)
                override fun send(bytes: ByteString) = sent.add(bytes)
                override fun close(code: Int, reason: String?) = true
                override fun cancel() = Unit
            }
            return socket
        }

        fun upgrade() = listener.onOpen(socket, Response.Builder().request(request).protocol(Protocol.HTTP_1_1)
            .code(101).message("Switching Protocols").build())

        fun message(text: String) = listener.onMessage(socket, text)
    }
}
