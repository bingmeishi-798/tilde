package local.tilde.android.pet

import android.content.res.AssetManager
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.KeywordSpotter
import com.k2fsa.sherpa.onnx.KeywordSpotterConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import local.tilde.android.platform.asr.AudioRecorder

/** Owned by the capture loop. Frames pass through the on-device model until it detects the wake word. */
internal class PetWakeDetector(assets: AssetManager) : AutoCloseable {
    private val spotter = KeywordSpotter(assets, KeywordSpotterConfig(
        featConfig = FeatureConfig(sampleRate = AudioRecorder.SAMPLE_RATE, featureDim = 80),
        modelConfig = OnlineModelConfig(
            transducer = OnlineTransducerModelConfig("$MODEL/encoder.onnx", "$MODEL/decoder.onnx", "$MODEL/joiner.onnx"),
            tokens = "$MODEL/tokens.txt",
            numThreads = 1,
            modelingUnit = "cjkchar",
        ),
        keywordsFile = "$MODEL/keywords.txt",
        keywordsScore = 1f,
        keywordsThreshold = 0.25f,
        numTrailingBlanks = 1,
    ))
    private val stream = try {
        spotter.createStream()
    } catch (error: Throwable) {
        spotter.release()
        throw error
    }

    fun heard(frame: ByteArray): Boolean {
        val samples = FloatArray(frame.size / 2) { index -> frame.pcmSample(index * 2) / 32_768f }
        stream.acceptWaveform(samples, AudioRecorder.SAMPLE_RATE)
        while (spotter.isReady(stream)) spotter.decode(stream)
        return spotter.getResult(stream).keyword.isNotBlank()
    }

    fun reset() = spotter.reset(stream)

    override fun close() {
        stream.release()
        spotter.release()
    }

    private companion object {
        const val MODEL = "pet/kws/zh-en-3m"
    }
}

internal fun ByteArray.pcmSample(offset: Int): Int =
    ((this[offset + 1].toInt() shl 8) or (this[offset].toInt() and 0xff))
