import { act, renderHook } from "@testing-library/react-native";
import { AppState, Keyboard, PermissionsAndroid, Platform } from "react-native";
import { ASR_ERROR_CODES, WARMUP_DELAY_MS } from "../constants";
import * as service from "../local-asr-service";
import * as modelManager from "../model-manager";
import { useVoiceInput } from "../use-voice-input";

jest.mock("../local-asr-service", () => ({
  isLocalAsrSupported: jest.fn(() => true),
  prepareLocalAsr: jest.fn(async () => {}),
  releaseLocalAsr: jest.fn(async () => {}),
  startLocalRecording: jest.fn(async () => {}),
  stopAndTranscribeLocal: jest.fn(async () => ({
    text: "午饭花了二十八元",
    durationMs: 2400,
    inferenceMs: 320,
  })),
  cancelLocalRecording: jest.fn(async () => {}),
  extractLocalArchive: jest.fn(async () => {}),
  subscribeLocalAsrEvents: jest.fn(() => ({ remove: jest.fn() })),
  extractErrorCode: jest.fn((err: unknown) =>
    err && typeof err === "object" && "code" in err
      ? String((err as { code: unknown }).code)
      : null,
  ),
}));

jest.mock("../model-manager", () => ({
  ModelDownloadCanceledError: class ModelDownloadCanceledError extends Error {},
  downloadVoiceModel: jest.fn(),
  getInstalledModelInfo: jest.fn(),
}));

describe("useVoiceInput", () => {
  let handlers: service.LocalAsrEventHandlers = {};
  let appStateListener: ((next: string) => void) | null = null;
  const origOS = Platform.OS;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    handlers = {};
    appStateListener = null;
    (Platform as { OS: string }).OS = "android";

    jest.spyOn(Keyboard, "dismiss").mockImplementation(() => {});
    jest.spyOn(AppState, "addEventListener").mockImplementation((_evt, fn) => {
      appStateListener = fn as (next: string) => void;
      return { remove: jest.fn() };
    });
    jest
      .spyOn(PermissionsAndroid, "request")
      .mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
    jest.mocked(service.subscribeLocalAsrEvents).mockImplementation((h) => {
      handlers = h;
      return { remove: jest.fn() };
    });
    jest.mocked(service.isLocalAsrSupported).mockReturnValue(true);
    jest.mocked(modelManager.getInstalledModelInfo).mockReturnValue({
      installed: true,
      dirUri: "file:///doc/asr-models/sense-voice-small-int8",
      diskUsageBytes: 237_431_441,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    (Platform as { OS: string }).OS = origOS;
    jest.restoreAllMocks();
  });

  it("never requests RECORD_AUDIO on mount or warmup", () => {
    const { result } = renderHook(() =>
      useVoiceInput({ onTranscribed: jest.fn() }),
    );
    expect(PermissionsAndroid.request).not.toHaveBeenCalled();

    act(() => {
      result.current.scheduleWarmup();
    });
    expect(service.prepareLocalAsr).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(WARMUP_DELAY_MS);
    });
    expect(service.prepareLocalAsr).toHaveBeenCalledTimes(1);
    expect(PermissionsAndroid.request).not.toHaveBeenCalled();
  });

  it("shows model_missing without requesting permission when model is absent", async () => {
    jest.mocked(modelManager.getInstalledModelInfo).mockReturnValue(null);
    const { result } = renderHook(() =>
      useVoiceInput({ onTranscribed: jest.fn() }),
    );

    await act(async () => {
      result.current.onMicPress();
    });

    expect(result.current.state).toBe("model_missing");
    expect(PermissionsAndroid.request).not.toHaveBeenCalled();
    expect(service.startLocalRecording).not.toHaveBeenCalled();
  });

  it("records, updates level/duration, transcribes, and delivers transcript", async () => {
    const onTranscribed = jest.fn();
    const { result } = renderHook(() => useVoiceInput({ onTranscribed }));

    await act(async () => {
      result.current.onMicPress();
    });
    expect(PermissionsAndroid.request).toHaveBeenCalledTimes(1);
    expect(Keyboard.dismiss).toHaveBeenCalledTimes(1);
    expect(result.current.state).toBe("recording");

    act(() => {
      handlers.onLevel?.({ rms: 0.1, db: -20, durationMs: 3200 });
    });
    expect(result.current.durationMs).toBe(3200);
    expect(result.current.level).toBeCloseTo(0.55);

    await act(async () => {
      await result.current.stopRecording();
    });
    expect(onTranscribed).toHaveBeenCalledWith("午饭花了二十八元");
    expect(result.current.state).toBe("idle");
  });

  it("surfaces HyperOS microphone hint on silent_audio error", async () => {
    jest.mocked(service.stopAndTranscribeLocal).mockRejectedValueOnce({
      code: ASR_ERROR_CODES.SILENT_AUDIO,
    });
    const { result } = renderHook(() =>
      useVoiceInput({ onTranscribed: jest.fn() }),
    );

    await act(async () => {
      result.current.onMicPress();
    });
    await act(async () => {
      await result.current.stopRecording();
    });

    expect(result.current.state).toBe("error");
    expect(result.current.error?.code).toBe(ASR_ERROR_CODES.SILENT_AUDIO);
    expect(result.current.error?.canOpenSettings).toBe(true);
    expect(result.current.error?.message).toContain("HyperOS");
  });

  it("auto-transcribes on max duration and releases recognizer on background", async () => {
    const onTranscribed = jest.fn();
    const { result } = renderHook(() => useVoiceInput({ onTranscribed }));

    await act(async () => {
      result.current.onMicPress();
    });
    await act(async () => {
      handlers.onMaxDuration?.({ durationMs: 60_000 });
    });
    expect(onTranscribed).toHaveBeenCalledTimes(1);

    act(() => {
      appStateListener?.("background");
    });
    expect(service.releaseLocalAsr).toHaveBeenCalled();
  });
});
