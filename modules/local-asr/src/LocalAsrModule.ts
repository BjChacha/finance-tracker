import { NativeModule, requireOptionalNativeModule } from "expo";

export type LocalAsrLevelEvent = {
  /** Normalized RMS amplitude in [0, 1]. */
  rms: number;
  /** Approximate loudness in dBFS clamped to [-60, 0]. */
  db: number;
  /** Elapsed recording duration in milliseconds. */
  durationMs: number;
};

export type LocalAsrSilentAudioEvent = {
  code: "silent_audio";
  durationMs: number;
};

export type LocalAsrMaxDurationEvent = {
  durationMs: number;
};

export type LocalAsrTranscribeResult = {
  text: string;
  durationMs: number;
  inferenceMs: number;
};

type LocalAsrEvents = {
  onLevel: (event: LocalAsrLevelEvent) => void;
  onSilentAudio: (event: LocalAsrSilentAudioEvent) => void;
  onMaxDuration: (event: LocalAsrMaxDurationEvent) => void;
};

declare class LocalAsrNativeModule extends NativeModule<LocalAsrEvents> {
  isSupported(): boolean;
  prepare(modelDir: string, language?: string): Promise<void>;
  release(): Promise<void>;
  startRecording(): Promise<void>;
  stopAndTranscribe(
    modelDir: string,
    language?: string,
  ): Promise<LocalAsrTranscribeResult>;
  cancelRecording(): Promise<void>;
  extractArchive(archivePath: string, destDir: string): Promise<void>;
}

export default requireOptionalNativeModule<LocalAsrNativeModule>("LocalAsr");
