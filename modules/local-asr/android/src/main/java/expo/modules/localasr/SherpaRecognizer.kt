package expo.modules.localasr

import android.content.Context
import android.net.Uri
import android.os.SystemClock
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import java.io.File
import java.util.concurrent.Callable
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.Future

internal data class TranscriptionOutput(
    val text: String,
    val inferenceMs: Long,
)

/**
 * Single-threaded wrapper around sherpa-onnx SenseVoice-Small (int8) and Silero VAD.
 * All native model loading, decoding, and teardown run strictly on a dedicated worker thread.
 */
internal class SherpaRecognizer {
    private val executor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "LocalAsrSherpa").apply { isDaemon = true }
    }

    private var recognizer: OfflineRecognizer? = null
    private var vad: Vad? = null
    private var loadedModelDir: String? = null
    private var loadedLanguage: String? = null

    fun prepareAsync(modelDir: String, language: String): Future<Unit> {
        return executor.submit(Callable<Unit> {
            ensureRecognizerLocked(normalizePath(modelDir), normalizeLanguage(language))
        })
    }

    fun transcribeAsync(
        context: Context,
        samples: FloatArray,
        modelDir: String,
        language: String,
    ): Future<TranscriptionOutput> {
        val appCtx = context.applicationContext
        return executor.submit(Callable {
            val normalizedDir = normalizePath(modelDir)
            val normalizedLang = normalizeLanguage(language)
            val rec = ensureRecognizerLocked(normalizedDir, normalizedLang)
            val startMs = SystemClock.elapsedRealtime()
            val text = if (samples.isEmpty()) {
                ""
            } else if (samples.size <= LONG_AUDIO_THRESHOLD_SAMPLES) {
                decodeChunk(rec, samples)
            } else {
                decodeLongAudio(appCtx, rec, samples)
            }
            val elapsedMs = SystemClock.elapsedRealtime() - startMs
            TranscriptionOutput(text = text.trim(), inferenceMs = elapsedMs)
        })
    }

    fun releaseAsync(): Future<Unit> {
        return executor.submit(Callable {
            releaseLocked()
        })
    }

    private fun ensureRecognizerLocked(modelDir: String, language: String): OfflineRecognizer {
        val existing = recognizer
        if (existing != null && loadedModelDir == modelDir && loadedLanguage == language) {
            return existing
        }

        val dir = File(modelDir)
        val modelFile = File(dir, MODEL_FILE_NAME)
        val tokensFile = File(dir, TOKENS_FILE_NAME)
        if (!modelFile.isFile || !tokensFile.isFile) {
            throw LocalAsrException(
                "model_missing",
                "Required model files missing in $modelDir",
            )
        }

        releaseRecognizerOnlyLocked()

        val numThreads = (Runtime.getRuntime().availableProcessors() / 2).coerceIn(2, 4)
        val senseVoiceConfig = OfflineSenseVoiceModelConfig().apply {
            this.model = modelFile.absolutePath
            this.language = language
            this.useInverseTextNormalization = true
        }
        val modelConfig = OfflineModelConfig().apply {
            this.senseVoice = senseVoiceConfig
            this.tokens = tokensFile.absolutePath
            this.numThreads = numThreads
            this.provider = "cpu"
            this.debug = false
        }
        val featConfig = FeatureConfig().apply {
            this.sampleRate = SAMPLE_RATE
            this.featureDim = 80
        }
        val config = OfflineRecognizerConfig().apply {
            this.featConfig = featConfig
            this.modelConfig = modelConfig
        }

        return try {
            val created = OfflineRecognizer(assetManager = null, config = config)
            recognizer = created
            loadedModelDir = modelDir
            loadedLanguage = language
            created
        } catch (error: Throwable) {
            throw LocalAsrException("model_load_failed", "Failed to load SenseVoice model", error)
        }
    }

    private fun ensureVadLocked(context: Context): Vad {
        val existing = vad
        if (existing != null) {
            existing.reset()
            return existing
        }

        val vadFile = extractSileroVadIfNeeded(context)
        val sileroConfig = SileroVadModelConfig().apply {
            this.model = vadFile.absolutePath
            this.threshold = 0.5f
            this.minSilenceDuration = 0.5f
            this.minSpeechDuration = 0.25f
            this.windowSize = VAD_WINDOW_SIZE
            this.maxSpeechDuration = MAX_SEGMENT_SECONDS.toFloat()
        }
        val vadConfig = VadModelConfig().apply {
            this.sileroVadModelConfig = sileroConfig
            this.sampleRate = SAMPLE_RATE
            this.numThreads = 1
            this.provider = "cpu"
            this.debug = false
        }

        val created = Vad(assetManager = null, config = vadConfig)
        vad = created
        return created
    }

    private fun extractSileroVadIfNeeded(context: Context): File {
        val dir = File(context.noBackupFilesDir, "local-asr")
        val target = File(dir, SILERO_VAD_ASSET)
        if (target.isFile && target.length() > 0L) {
            return target
        }
        dir.mkdirs()
        val tmp = File(dir, "$SILERO_VAD_ASSET.tmp")
        context.assets.open(SILERO_VAD_ASSET).use { input ->
            tmp.outputStream().use { output ->
                input.copyTo(output, bufferSize = 32 * 1024)
            }
        }
        if (target.exists()) target.delete()
        if (!tmp.renameTo(target)) {
            tmp.copyTo(target, overwrite = true)
            tmp.delete()
        }
        return target
    }

    private fun decodeLongAudio(
        context: Context,
        rec: OfflineRecognizer,
        samples: FloatArray,
    ): String {
        val segments = mutableListOf<FloatArray>()
        try {
            val detector = ensureVadLocked(context)
            var offset = 0
            while (offset < samples.size) {
                val end = minOf(offset + VAD_WINDOW_SIZE, samples.size)
                val chunk = samples.copyOfRange(offset, end)
                if (chunk.size == VAD_WINDOW_SIZE) {
                    detector.acceptWaveform(chunk)
                } else {
                    val padded = FloatArray(VAD_WINDOW_SIZE)
                    chunk.copyInto(padded)
                    detector.acceptWaveform(padded)
                }
                while (!detector.empty()) {
                    val seg = detector.front().samples
                    detector.pop()
                    appendBoundedSegments(segments, seg)
                }
                offset = end
            }
            detector.flush()
            while (!detector.empty()) {
                val seg = detector.front().samples
                detector.pop()
                appendBoundedSegments(segments, seg)
            }
        } catch (_: Throwable) {
            // Fall back to fixed <= 20s chunks if VAD asset cannot load on a given build.
            segments.clear()
        }

        if (segments.isEmpty()) {
            appendBoundedSegments(segments, samples)
        }

        val builder = StringBuilder()
        for (segment in segments) {
            val piece = decodeChunk(rec, segment).trim()
            if (piece.isEmpty()) continue
            if (builder.isNotEmpty() && !endsWithPunctuation(builder[builder.length - 1])) {
                builder.append('，')
            }
            builder.append(piece)
        }
        return builder.toString()
    }

    private fun appendBoundedSegments(out: MutableList<FloatArray>, samples: FloatArray) {
        if (samples.isEmpty()) return
        if (samples.size <= MAX_SEGMENT_SAMPLES) {
            out.add(samples)
            return
        }
        var offset = 0
        while (offset < samples.size) {
            val end = minOf(offset + MAX_SEGMENT_SAMPLES, samples.size)
            out.add(samples.copyOfRange(offset, end))
            offset = end
        }
    }

    private fun decodeChunk(rec: OfflineRecognizer, samples: FloatArray): String {
        val stream = rec.createStream()
        return try {
            stream.acceptWaveform(samples, SAMPLE_RATE)
            rec.decode(stream)
            rec.getResult(stream).text.trim()
        } catch (error: Throwable) {
            throw LocalAsrException("transcribe_failed", "Speech decoding failed", error)
        } finally {
            stream.release()
        }
    }

    private fun releaseRecognizerOnlyLocked() {
        try {
            recognizer?.release()
        } catch (_: Throwable) {
            // Ignore teardown errors
        } finally {
            recognizer = null
            loadedModelDir = null
            loadedLanguage = null
        }
    }

    private fun releaseLocked() {
        releaseRecognizerOnlyLocked()
        try {
            vad?.release()
        } catch (_: Throwable) {
            // Ignore teardown errors
        } finally {
            vad = null
        }
    }

    private fun endsWithPunctuation(ch: Char): Boolean {
        return ch == '。' || ch == '，' || ch == '？' || ch == '！' || ch == '；' ||
            ch == '.' || ch == ',' || ch == '?' || ch == '!' || ch == ';'
    }

    private fun normalizeLanguage(language: String): String {
        val trimmed = language.trim()
        return if (trimmed.isEmpty()) "zh" else trimmed
    }

    companion object {
        const val SAMPLE_RATE = 16000
        const val MODEL_FILE_NAME = "model.int8.onnx"
        const val TOKENS_FILE_NAME = "tokens.txt"
        const val SILERO_VAD_ASSET = "silero_vad.onnx"
        const val LONG_AUDIO_THRESHOLD_SECONDS = 25
        const val LONG_AUDIO_THRESHOLD_SAMPLES = SAMPLE_RATE * LONG_AUDIO_THRESHOLD_SECONDS
        const val MAX_SEGMENT_SECONDS = 20
        const val MAX_SEGMENT_SAMPLES = SAMPLE_RATE * MAX_SEGMENT_SECONDS
        const val VAD_WINDOW_SIZE = 512

        fun normalizePath(uriOrPath: String): String {
            return if (uriOrPath.startsWith("file://")) {
                Uri.parse(uriOrPath).path ?: uriOrPath.removePrefix("file://")
            } else {
                uriOrPath
            }
        }
    }
}
