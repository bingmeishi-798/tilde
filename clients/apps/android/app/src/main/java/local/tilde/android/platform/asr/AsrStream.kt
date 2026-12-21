package local.tilde.android.platform.asr

/** One recognition connection. Audio may arrive before the socket opens. */
internal interface AsrStream {
    interface Listener {
        fun onPartial(text: String)
        fun onFinal(text: String)
        fun onError(error: AsrError)
    }

    fun start(listener: Listener)
    fun sendAudio(pcm: ByteArray, length: Int)
    fun finish()
    fun cancel()
}
