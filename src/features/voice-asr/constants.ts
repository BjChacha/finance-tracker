export const VOICE_MODEL_ID = "sense-voice-small-int8";
export const VOICE_MODEL_DIR_RELATIVE = "asr-models/sense-voice-small-int8";

export const MODEL_FILE_NAME = "model.int8.onnx";
export const MODEL_FILE_SIZE = 237_115_547;
export const MODEL_FILE_SHA256 =
  "12ca1a2ae7ecf3e0019ef2822307ee0b5cadc9196569e379b4c4026f8205276d";

export const TOKENS_FILE_NAME = "tokens.txt";
export const TOKENS_FILE_SIZE = 315_894;
export const TOKENS_FILE_SHA256 =
  "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc";

export const TOTAL_MODEL_BYTES = MODEL_FILE_SIZE + TOKENS_FILE_SIZE;
export const ARCHIVE_FILE_NAME =
  "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2";
export const ARCHIVE_FILE_SIZE = 165_783_878;

export const MAX_RECORDING_MS = 60_000;
export const WARMUP_DELAY_MS = 400;
export const MIRROR_PROBE_TIMEOUT_MS = 3_000;
export const DOWNLOAD_STALL_TIMEOUT_MS = 20_000;

export const AUTO_PARSE_SETTING_KEY = "voiceAsr.autoParseAfterTranscribe.v1";

export const ASR_ERROR_CODES = {
  PERMISSION_DENIED: "permission_denied",
  SILENT_AUDIO: "silent_audio",
  MODEL_MISSING: "model_missing",
  MODEL_LOAD_FAILED: "model_load_failed",
  RECORDER_INIT_FAILED: "recorder_init_failed",
  NOT_RECORDING: "not_recording",
  TRANSCRIBE_FAILED: "transcribe_failed",
  EXTRACT_FAILED: "extract_failed",
} as const;
