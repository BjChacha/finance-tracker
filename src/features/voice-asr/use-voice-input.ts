import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  Keyboard,
  Linking,
  PermissionsAndroid,
  Platform,
} from "react-native";
import {
  ASR_ERROR_CODES,
  MAX_RECORDING_MS,
  WARMUP_DELAY_MS,
} from "./constants";
import { voiceLabels } from "./labels";
import {
  cancelLocalRecording,
  extractErrorCode,
  isLocalAsrSupported,
  prepareLocalAsr,
  releaseLocalAsr,
  startLocalRecording,
  stopAndTranscribeLocal,
  subscribeLocalAsrEvents,
} from "./local-asr-service";
import {
  ModelDownloadCanceledError,
  downloadVoiceModel,
  getInstalledModelInfo,
  type ModelDownloadState,
} from "./model-manager";

export type VoiceInputState =
  | "idle"
  | "model_missing"
  | "recording"
  | "transcribing"
  | "permission_denied"
  | "error";

export type VoiceErrorState = {
  code: string;
  message: string;
  canOpenSettings: boolean;
};

export type UseVoiceInputOptions = {
  onTranscribed: (text: string) => void;
  language?: string;
};

export function useVoiceInput({
  onTranscribed,
  language = "zh",
}: UseVoiceInputOptions) {
  const [state, setState] = useState<VoiceInputState>("idle");
  const [durationMs, setDurationMs] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<VoiceErrorState | null>(null);
  const [downloadState, setDownloadState] = useState<ModelDownloadState>({
    phase: "not_installed",
  });

  const stateRef = useRef<VoiceInputState>("idle");
  const modelDirRef = useRef<string | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const warmupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stoppingRef = useRef(false);
  const onTranscribedRef = useRef(onTranscribed);
  onTranscribedRef.current = onTranscribed;

  const setVoiceState = useCallback((next: VoiceInputState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const clearWarmupTimer = useCallback(() => {
    if (warmupTimerRef.current !== null) {
      clearTimeout(warmupTimerRef.current);
      warmupTimerRef.current = null;
    }
  }, []);

  const finishAndTranscribe = useCallback(async () => {
    if (stoppingRef.current || stateRef.current !== "recording") return;
    stoppingRef.current = true;
    const modelDir = modelDirRef.current ?? getInstalledModelInfo()?.dirUri;
    if (!modelDir) {
      await cancelLocalRecording();
      setVoiceState("model_missing");
      stoppingRef.current = false;
      return;
    }
    setVoiceState("transcribing");
    try {
      const result = await stopAndTranscribeLocal(modelDir, language);
      const text = result.text.trim();
      setVoiceState("idle");
      setDurationMs(0);
      setLevel(0);
      setError(null);
      if (text) {
        onTranscribedRef.current(text);
      } else {
        setError({
          code: "empty_transcript",
          message: voiceLabels.emptyTranscript,
          canOpenSettings: false,
        });
        setVoiceState("error");
      }
    } catch (err) {
      const code = extractErrorCode(err) ?? ASR_ERROR_CODES.TRANSCRIBE_FAILED;
      setDurationMs(0);
      setLevel(0);
      if (code === ASR_ERROR_CODES.SILENT_AUDIO) {
        setError({
          code,
          message: voiceLabels.silentAudioHint,
          canOpenSettings: true,
        });
      } else if (code === ASR_ERROR_CODES.PERMISSION_DENIED) {
        setError({
          code,
          message: voiceLabels.permissionDenied,
          canOpenSettings: true,
        });
        setVoiceState("permission_denied");
        stoppingRef.current = false;
        return;
      } else if (code === ASR_ERROR_CODES.MODEL_MISSING) {
        setDownloadState({ phase: "not_installed" });
        setVoiceState("model_missing");
        stoppingRef.current = false;
        return;
      } else {
        setError({
          code,
          message: voiceLabels.transcribeFailedHint,
          canOpenSettings: false,
        });
      }
      setVoiceState("error");
    } finally {
      stoppingRef.current = false;
    }
  }, [language, setVoiceState]);

  useEffect(() => {
    const sub = subscribeLocalAsrEvents({
      onLevel: (event) => {
        if (stateRef.current !== "recording") return;
        setDurationMs(Math.min(MAX_RECORDING_MS, event.durationMs));
        // Scale raw RMS gently so ordinary speech fills waveform bars nicely.
        const normalized = Math.min(1, Math.max(0, event.rms * 5.5));
        setLevel(normalized);
      },
      onSilentAudio: () => {
        if (stateRef.current !== "recording") return;
        setError({
          code: ASR_ERROR_CODES.SILENT_AUDIO,
          message: voiceLabels.silentAudioHint,
          canOpenSettings: true,
        });
      },
      onMaxDuration: () => {
        if (stateRef.current === "recording") {
          void finishAndTranscribe();
        }
      },
    });
    return () => sub.remove();
  }, [finishAndTranscribe]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      if (next !== "background" && next !== "inactive") return;
      clearWarmupTimer();
      if (stateRef.current === "recording") {
        void cancelLocalRecording();
        setDurationMs(0);
        setLevel(0);
        setVoiceState("idle");
      }
      void releaseLocalAsr();
    });
    return () => {
      sub.remove();
      clearWarmupTimer();
      downloadAbortRef.current?.abort();
      downloadAbortRef.current = null;
      void cancelLocalRecording();
      void releaseLocalAsr();
    };
  }, [clearWarmupTimer, setVoiceState]);

  const scheduleWarmup = useCallback(() => {
    clearWarmupTimer();
    warmupTimerRef.current = setTimeout(() => {
      warmupTimerRef.current = null;
      if (!isLocalAsrSupported()) return;
      const installed = getInstalledModelInfo();
      if (!installed) return;
      modelDirRef.current = installed.dirUri;
      void prepareLocalAsr(installed.dirUri, language).catch(() => {
        // Warmup is strictly best-effort; errors surface on explicit recording.
      });
    }, WARMUP_DELAY_MS);
  }, [clearWarmupTimer, language]);

  const startRecording = useCallback(async () => {
    if (!isLocalAsrSupported()) {
      setError({
        code: "unsupported",
        message: voiceLabels.unsupportedHint,
        canOpenSettings: false,
      });
      setVoiceState("error");
      return;
    }

    const installed = getInstalledModelInfo();
    if (!installed) {
      setError(null);
      setDownloadState({ phase: "not_installed" });
      setVoiceState("model_missing");
      return;
    }
    modelDirRef.current = installed.dirUri;

    if (Platform.OS === "android") {
      const result = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      );
      if (result !== PermissionsAndroid.RESULTS.GRANTED) {
        setError({
          code: ASR_ERROR_CODES.PERMISSION_DENIED,
          message: voiceLabels.permissionDenied,
          canOpenSettings: true,
        });
        setVoiceState("permission_denied");
        return;
      }
    }

    Keyboard.dismiss();
    setError(null);
    setDurationMs(0);
    setLevel(0);
    try {
      await startLocalRecording();
      setVoiceState("recording");
    } catch (err) {
      const code = extractErrorCode(err) ?? ASR_ERROR_CODES.RECORDER_INIT_FAILED;
      setError({
        code,
        message:
          code === ASR_ERROR_CODES.PERMISSION_DENIED
            ? voiceLabels.permissionDenied
            : voiceLabels.recorderFailedHint,
        canOpenSettings: code === ASR_ERROR_CODES.PERMISSION_DENIED,
      });
      setVoiceState(
        code === ASR_ERROR_CODES.PERMISSION_DENIED
          ? "permission_denied"
          : "error",
      );
    }
  }, [setVoiceState]);

  const onMicPress = useCallback(() => {
    if (stateRef.current === "recording") {
      void finishAndTranscribe();
      return;
    }
    if (stateRef.current === "transcribing") return;
    void startRecording();
  }, [finishAndTranscribe, startRecording]);

  const cancelRecording = useCallback(async () => {
    await cancelLocalRecording();
    setDurationMs(0);
    setLevel(0);
    setError(null);
    setVoiceState("idle");
  }, [setVoiceState]);

  const startModelDownload = useCallback(async () => {
    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setError(null);
    try {
      const info = await downloadVoiceModel({
        signal: controller.signal,
        onStateChange: (next) => setDownloadState(next),
      });
      if (downloadAbortRef.current === controller) {
        downloadAbortRef.current = null;
      }
      modelDirRef.current = info.dirUri;
      setVoiceState("idle");
    } catch (err) {
      if (downloadAbortRef.current === controller) {
        downloadAbortRef.current = null;
      }
      if (err instanceof ModelDownloadCanceledError || controller.signal.aborted) {
        setDownloadState({ phase: "canceled" });
        return;
      }
      // downloadVoiceModel already emitted the error phase state.
    }
  }, [setVoiceState]);

  const cancelModelDownload = useCallback(() => {
    downloadAbortRef.current?.abort();
  }, []);

  const dismissOverlay = useCallback(() => {
    downloadAbortRef.current?.abort();
    setError(null);
    setVoiceState("idle");
  }, [setVoiceState]);

  const openAppSettings = useCallback(() => {
    void Linking.openSettings().catch(() => {});
  }, []);

  return {
    state,
    durationMs,
    maxDurationMs: MAX_RECORDING_MS,
    level,
    error,
    downloadState,
    onMicPress,
    stopRecording: finishAndTranscribe,
    cancelRecording,
    startModelDownload,
    cancelModelDownload,
    dismissOverlay,
    openAppSettings,
    scheduleWarmup,
  };
}
