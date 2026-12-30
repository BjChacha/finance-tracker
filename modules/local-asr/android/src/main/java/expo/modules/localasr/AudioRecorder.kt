package expo.modules.localasr

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Process
import androidx.core.content.ContextCompat
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.log10
import kotlin.math.sqrt

internal class LocalAsrException(
    val code: String,
    override val message: String,
    cause: Throwable? = null,
) : Exception(message, cause)

internal data class RecordedAudio(
    val samples: FloatArray,
    val durationMs: Long,
    val allZero: Boolean,
)

/**
 * Captures 16 kHz mono PCM16 directly into an in-memory FloatArray (max 60s),
 * emitting throttled RMS/dBFS level updates (~16 Hz) and detecting HyperOS
 * zeroed-buffer microphone blocks (> 1.5s of pure digital zeros).
 */
internal class AudioRecorder(
    private val onLevel: (rms: Double, db: Double, durationMs: Long) -> Unit,
    private val onSilentAudio: (durationMs: Long) -> Unit,
    private val onMaxDuration: (durationMs: Long) -> Unit,
) {
    private val lock = Any()
    private val running = AtomicBoolean(false)
    private var captureThread: Thread? = null
    private var pcmBuffer = FloatArray(0)
    private var sampleCount = 0
    private var maxAbsObserved = 0
    private var silentReported = false

    fun isRecording(): Boolean = running.get()

    @SuppressLint("MissingPermission")
    fun start(context: Context) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            throw LocalAsrException("permission_denied", "Microphone permission is required")
        }

        synchronized(lock) {
            if (running.get()) {
                cancelLocked()
            }

            val minBufBytes = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL_CONFIG, AUDIO_FORMAT)
            if (minBufBytes <= 0) {
                throw LocalAsrException("recorder_init_failed", "AudioRecord buffer size unavailable: $minBufBytes")
            }
            val bufferBytes = maxOf(minBufBytes * 2, READ_CHUNK_SAMPLES * 2 * 4)
            val audioRecord = createAudioRecord(bufferBytes)
                ?: throw LocalAsrException("recorder_init_failed", "Failed to initialize AudioRecord")

            pcmBuffer = FloatArray(MAX_SAMPLES)
            sampleCount = 0
            maxAbsObserved = 0
            silentReported = false
            running.set(true)

            try {
                audioRecord.startRecording()
            } catch (error: Throwable) {
                running.set(false)
                safeRelease(audioRecord)
                throw LocalAsrException("recorder_init_failed", "Failed to start recording", error)
            }

            if (audioRecord.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
                running.set(false)
                safeRelease(audioRecord)
                throw LocalAsrException("recorder_init_failed", "AudioRecord did not enter recording state")
            }

            val thread = Thread({
                captureLoop(audioRecord)
            }, "LocalAsrAudioCapture").apply {
                isDaemon = true
            }
            captureThread = thread
            thread.start()
        }
    }

    fun stop(): RecordedAudio {
        val thread: Thread?
        synchronized(lock) {
            if (!running.get() && sampleCount == 0 && captureThread == null) {
                throw LocalAsrException("not_recording", "No active recording session")
            }
            running.set(false)
            thread = captureThread
        }

        joinQuietly(thread)

        synchronized(lock) {
            captureThread = null
            val count = sampleCount
            val samples = pcmBuffer.copyOf(count)
            val durationMs = (count.toLong() * 1000L) / SAMPLE_RATE
            val allZero = count > 0 && maxAbsObserved == 0
            pcmBuffer = FloatArray(0)
            sampleCount = 0
            return RecordedAudio(
                samples = samples,
                durationMs = durationMs,
                allZero = allZero && durationMs >= SILENT_THRESHOLD_MS,
            )
        }
    }

    fun cancel() {
        val thread: Thread?
        synchronized(lock) {
            thread = if (running.getAndSet(false)) captureThread else captureThread
        }
        joinQuietly(thread)
        synchronized(lock) {
            captureThread = null
            pcmBuffer = FloatArray(0)
            sampleCount = 0
            maxAbsObserved = 0
            silentReported = false
        }
    }

    private fun cancelLocked() {
        running.set(false)
        val thread = captureThread
        captureThread = null
        if (thread != null && thread !== Thread.currentThread()) {
            thread.join(800)
        }
        pcmBuffer = FloatArray(0)
        sampleCount = 0
        maxAbsObserved = 0
        silentReported = false
    }

    @SuppressLint("MissingPermission")
    private fun createAudioRecord(bufferBytes: Int): AudioRecord? {
        val sources = intArrayOf(
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            MediaRecorder.AudioSource.MIC,
        )
        for (source in sources) {
            val candidate = try {
                AudioRecord(source, SAMPLE_RATE, CHANNEL_CONFIG, AUDIO_FORMAT, bufferBytes)
            } catch (_: Throwable) {
                null
            }
            if (candidate != null && candidate.state == AudioRecord.STATE_INITIALIZED) {
                return candidate
            }
            if (candidate != null) {
                safeRelease(candidate)
            }
        }
        return null
    }

    private fun captureLoop(audioRecord: AudioRecord) {
        Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
        val shortBuf = ShortArray(READ_CHUNK_SAMPLES)
        var lastEmitNs = 0L
        var accumSq = 0.0
        var accumCount = 0
        var hitMaxDuration = false

        try {
            while (running.get()) {
                val read = audioRecord.read(shortBuf, 0, shortBuf.size)
                if (read < 0) {
                    break
                }
                if (read == 0) {
                    continue
                }

                var durationMs = 0L
                var shouldNotifySilent = false
                synchronized(lock) {
                    val remaining = pcmBuffer.size - sampleCount
                    if (remaining <= 0) {
                        hitMaxDuration = true
                        running.set(false)
                    } else {
                        val toCopy = minOf(read, remaining)
                        var idx = 0
                        while (idx < toCopy) {
                            val s = shortBuf[idx]
                            val absSample = abs(s.toInt())
                            if (absSample > maxAbsObserved) {
                                maxAbsObserved = absSample
                            }
                            val normalized = s / 32768.0f
                            pcmBuffer[sampleCount + idx] = normalized
                            accumSq += normalized.toDouble() * normalized.toDouble()
                            idx++
                        }
                        sampleCount += toCopy
                        accumCount += toCopy
                        durationMs = (sampleCount.toLong() * 1000L) / SAMPLE_RATE

                        if (!silentReported && maxAbsObserved == 0 && durationMs >= SILENT_THRESHOLD_MS) {
                            silentReported = true
                            shouldNotifySilent = true
                        }
                        if (sampleCount >= MAX_SAMPLES) {
                            hitMaxDuration = true
                            running.set(false)
                        }
                    }
                }

                val nowNs = System.nanoTime()
                if (accumCount > 0 && (nowNs - lastEmitNs >= LEVEL_INTERVAL_NS || hitMaxDuration)) {
                    val rms = sqrt(accumSq / accumCount).coerceIn(0.0, 1.0)
                    val db = if (rms > 1e-7) (20.0 * log10(rms)).coerceIn(-60.0, 0.0) else -60.0
                    accumSq = 0.0
                    accumCount = 0
                    lastEmitNs = nowNs
                    onLevel(rms, db, durationMs)
                }

                if (shouldNotifySilent) {
                    onSilentAudio(durationMs)
                }
            }
        } finally {
            safeRelease(audioRecord)
            if (hitMaxDuration) {
                onMaxDuration(MAX_DURATION_MS)
            }
        }
    }

    private fun joinQuietly(thread: Thread?) {
        if (thread == null || thread === Thread.currentThread()) return
        try {
            thread.join(1200)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        }
    }

    private fun safeRelease(record: AudioRecord) {
        try {
            if (record.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                record.stop()
            }
        } catch (_: Throwable) {
            // Best-effort stop during teardown
        }
        try {
            record.release()
        } catch (_: Throwable) {
            // Best-effort release during teardown
        }
    }

    companion object {
        const val SAMPLE_RATE = 16000
        const val CHANNEL_CONFIG = AudioFormat.CHANNEL_IN_MONO
        const val AUDIO_FORMAT = AudioFormat.ENCODING_PCM_16BIT
        const val MAX_DURATION_SEC = 60
        const val MAX_DURATION_MS = MAX_DURATION_SEC * 1000L
        const val MAX_SAMPLES = SAMPLE_RATE * MAX_DURATION_SEC
        const val SILENT_THRESHOLD_MS = 1500L
        private const val READ_CHUNK_SAMPLES = 960 // 60ms at 16 kHz
        private const val LEVEL_INTERVAL_NS = 60_000_000L // ~16.6 Hz
    }
}
