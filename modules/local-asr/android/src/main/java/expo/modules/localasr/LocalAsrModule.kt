package expo.modules.localasr

import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors

class LocalAsrModule : Module() {
    private val recognizer = SherpaRecognizer()
    private val ioExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "LocalAsrIO").apply { isDaemon = true }
    }

    private val recorder = AudioRecorder(
        onLevel = { rms, db, durationMs ->
            sendEvent(
                "onLevel",
                mapOf(
                    "rms" to rms,
                    "db" to db,
                    "durationMs" to durationMs.toDouble(),
                ),
            )
        },
        onSilentAudio = { durationMs ->
            sendEvent(
                "onSilentAudio",
                mapOf(
                    "code" to "silent_audio",
                    "durationMs" to durationMs.toDouble(),
                ),
            )
        },
        onMaxDuration = { durationMs ->
            sendEvent(
                "onMaxDuration",
                mapOf("durationMs" to durationMs.toDouble()),
            )
        },
    )

    override fun definition() =
        ModuleDefinition {
            Name("LocalAsr")

            Events("onLevel", "onSilentAudio", "onMaxDuration")

            Function("isSupported") {
                true
            }

            AsyncFunction("prepare") { modelDir: String, language: String?, promise: Promise ->
                val lang = language ?: "zh"
                ioExecutor.execute {
                    try {
                        recognizer.prepareAsync(modelDir, lang).get()
                        promise.resolve(null)
                    } catch (error: Throwable) {
                        rejectWithCode(promise, error, "model_load_failed")
                    }
                }
            }

            AsyncFunction("release") { promise: Promise ->
                ioExecutor.execute {
                    try {
                        recorder.cancel()
                        recognizer.releaseAsync().get()
                        promise.resolve(null)
                    } catch (error: Throwable) {
                        rejectWithCode(promise, error, "release_failed")
                    }
                }
            }

            AsyncFunction("startRecording") { promise: Promise ->
                val context = appContext.reactContext ?: appContext.currentActivity
                if (context == null) {
                    promise.reject(CodedException("recorder_init_failed", "React context unavailable", null))
                    return@AsyncFunction
                }
                ioExecutor.execute {
                    try {
                        recorder.start(context)
                        promise.resolve(null)
                    } catch (error: Throwable) {
                        rejectWithCode(promise, error, "recorder_init_failed")
                    }
                }
            }

            AsyncFunction("stopAndTranscribe") { modelDir: String, language: String?, promise: Promise ->
                val context = appContext.reactContext ?: appContext.currentActivity
                if (context == null) {
                    promise.reject(CodedException("transcribe_failed", "React context unavailable", null))
                    return@AsyncFunction
                }
                val lang = language ?: "zh"
                ioExecutor.execute {
                    try {
                        val recorded = recorder.stop()
                        if (recorded.allZero) {
                            promise.reject(
                                CodedException(
                                    "silent_audio",
                                    "Microphone returned only silent samples",
                                    null,
                                ),
                            )
                            return@execute
                        }
                        val output = recognizer
                            .transcribeAsync(context, recorded.samples, modelDir, lang)
                            .get()
                        promise.resolve(
                            mapOf(
                                "text" to output.text,
                                "durationMs" to recorded.durationMs.toDouble(),
                                "inferenceMs" to output.inferenceMs.toDouble(),
                            ),
                        )
                    } catch (error: Throwable) {
                        rejectWithCode(promise, error, "transcribe_failed")
                    }
                }
            }

            AsyncFunction("cancelRecording") { promise: Promise ->
                ioExecutor.execute {
                    recorder.cancel()
                    promise.resolve(null)
                }
            }

            AsyncFunction("extractArchive") { archivePath: String, destDir: String, promise: Promise ->
                ioExecutor.execute {
                    try {
                        ArchiveExtractor.extract(archivePath, destDir)
                        promise.resolve(null)
                    } catch (error: Throwable) {
                        rejectWithCode(promise, error, "extract_failed")
                    }
                }
            }

            OnDestroy {
                recorder.cancel()
                recognizer.releaseAsync()
                ioExecutor.shutdown()
            }
        }

    private fun rejectWithCode(promise: Promise, error: Throwable, fallbackCode: String) {
        val unwrapped = if (error is ExecutionException && error.cause != null) error.cause!! else error
        if (unwrapped is LocalAsrException) {
            promise.reject(CodedException(unwrapped.code, unwrapped.message, unwrapped.cause))
        } else {
            promise.reject(CodedException(fallbackCode, unwrapped.message ?: fallbackCode, unwrapped))
        }
    }
}
