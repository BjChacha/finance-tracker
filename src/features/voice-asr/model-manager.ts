import { Directory, File, Paths } from "expo-file-system";
import {
  ARCHIVE_FILE_NAME,
  DOWNLOAD_STALL_TIMEOUT_MS,
  MODEL_FILE_NAME,
  MODEL_FILE_SIZE,
  TOKENS_FILE_NAME,
  TOKENS_FILE_SIZE,
  TOTAL_MODEL_BYTES,
  VOICE_MODEL_DIR_RELATIVE,
} from "./constants";
import { voiceLabels } from "./labels";
import {
  extractLocalArchive,
  releaseLocalAsr,
} from "./local-asr-service";
import {
  DEFAULT_MODEL_MIRRORS,
  selectMirrorOrder,
  type MirrorProbeOptions,
  type ModelMirror,
} from "./mirrors";

export type ModelErrorCode =
  | "network"
  | "integrity"
  | "extract"
  | "storage"
  | "unknown";

export type ModelDownloadState =
  | { phase: "not_installed" }
  | { phase: "probing" }
  | {
      phase: "downloading";
      mirror: ModelMirror;
      bytesWritten: number;
      totalBytes: number;
      fileLabel: string;
    }
  | { phase: "extracting"; mirror: ModelMirror }
  | { phase: "verifying" }
  | { phase: "ready"; dirUri: string; diskUsageBytes: number }
  | { phase: "canceled" }
  | { phase: "error"; code: ModelErrorCode; message: string };

export type InstalledModelInfo = {
  installed: true;
  dirUri: string;
  diskUsageBytes: number;
};

export class ModelDownloadCanceledError extends Error {
  constructor() {
    super("Voice model download canceled");
    this.name = "ModelDownloadCanceledError";
  }
}

export class ModelDownloadError extends Error {
  code: ModelErrorCode;
  constructor(code: ModelErrorCode, message?: string) {
    super(message ?? voiceLabels.downloadErrors[code]);
    this.name = "ModelDownloadError";
    this.code = code;
  }
}

export type DownloadFileProgress = {
  bytesWritten: number;
  totalBytes: number;
};

export type ModelStorageAdapter = {
  getModelDirUri(): string;
  joinPath(parentUri: string, childName: string): string;
  fileExists(uri: string): boolean;
  fileSize(uri: string): number;
  ensureDir(uri: string): void;
  deletePath(uri: string): void;
  moveFile(fromUri: string, toUri: string): void;
  downloadFile(
    url: string,
    destUri: string,
    options: {
      signal: AbortSignal;
      onProgress: (progress: DownloadFileProgress) => void;
    },
  ): Promise<void>;
  extractArchive(archiveUri: string, destDirUri: string): Promise<void>;
  releaseRecognizer(): Promise<void>;
};

function joinUri(base: string, child: string): string {
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  const normalizedChild = child.startsWith("/") ? child.slice(1) : child;
  return `${normalizedBase}${normalizedChild}`;
}

export function createExpoModelStorageAdapter(): ModelStorageAdapter {
  const segments = VOICE_MODEL_DIR_RELATIVE.split("/");
  const modelDir = new Directory(Paths.document, ...segments);

  return {
    getModelDirUri: () => modelDir.uri,
    joinPath: joinUri,
    fileExists: (uri) => {
      try {
        return new File(uri).exists;
      } catch {
        return false;
      }
    },
    fileSize: (uri) => {
      try {
        const file = new File(uri);
        return file.exists ? file.size : 0;
      } catch {
        return 0;
      }
    },
    ensureDir: (uri) => {
      const dir = new Directory(uri);
      if (!dir.exists) {
        dir.create({ intermediates: true, idempotent: true });
      }
    },
    deletePath: (uri) => {
      try {
        const file = new File(uri);
        if (file.exists) {
          file.delete();
          return;
        }
      } catch {
        // Fall through to directory check
      }
      try {
        const dir = new Directory(uri);
        if (dir.exists) {
          dir.delete();
        }
      } catch {
        // Ignore missing/cleanup failures
      }
    },
    moveFile: (fromUri, toUri) => {
      const src = new File(fromUri);
      const dest = new File(toUri);
      if (dest.exists) {
        dest.delete();
      }
      src.move(dest);
    },
    downloadFile: async (url, destUri, { signal, onProgress }) => {
      const dest = new File(destUri);
      const task = File.createDownloadTask(url, dest, {
        signal,
        onProgress: ({ bytesWritten, totalBytes }) => {
          onProgress({ bytesWritten, totalBytes });
        },
      });
      const result = await task.downloadAsync();
      if (!result) {
        throw new Error("Download did not complete");
      }
    },
    extractArchive: extractLocalArchive,
    releaseRecognizer: releaseLocalAsr,
  };
}

let defaultAdapter: ModelStorageAdapter | null = null;

function getDefaultAdapter(): ModelStorageAdapter {
  if (!defaultAdapter) {
    defaultAdapter = createExpoModelStorageAdapter();
  }
  return defaultAdapter;
}

export function getVoiceModelDirUri(
  adapter: ModelStorageAdapter = getDefaultAdapter(),
): string {
  return adapter.getModelDirUri();
}

export function getInstalledModelInfo(
  adapter: ModelStorageAdapter = getDefaultAdapter(),
): InstalledModelInfo | null {
  const dirUri = adapter.getModelDirUri();
  const modelUri = adapter.joinPath(dirUri, MODEL_FILE_NAME);
  const tokensUri = adapter.joinPath(dirUri, TOKENS_FILE_NAME);
  if (!adapter.fileExists(modelUri) || !adapter.fileExists(tokensUri)) {
    return null;
  }
  const modelSize = adapter.fileSize(modelUri);
  const tokensSize = adapter.fileSize(tokensUri);
  if (modelSize !== MODEL_FILE_SIZE || tokensSize !== TOKENS_FILE_SIZE) {
    return null;
  }
  return {
    installed: true,
    dirUri,
    diskUsageBytes: modelSize + tokensSize,
  };
}

export async function deleteInstalledModel(
  adapter: ModelStorageAdapter = getDefaultAdapter(),
): Promise<void> {
  await adapter.releaseRecognizer();
  adapter.deletePath(adapter.getModelDirUri());
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof ModelDownloadCanceledError ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function createRunId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function downloadWithStallWatchdog(
  adapter: ModelStorageAdapter,
  url: string,
  destUri: string,
  parentSignal: AbortSignal,
  stallTimeoutMs: number,
  onProgress: (progress: DownloadFileProgress) => void,
): Promise<void> {
  const attemptController = new AbortController();
  let stalled = false;
  let stallTimer: ReturnType<typeof setTimeout> | null = null;

  const resetTimer = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      stalled = true;
      attemptController.abort();
    }, stallTimeoutMs);
  };

  const onParentAbort = () => attemptController.abort();
  if (parentSignal.aborted) {
    throw new ModelDownloadCanceledError();
  }
  parentSignal.addEventListener("abort", onParentAbort, { once: true });
  resetTimer();

  try {
    await adapter.downloadFile(url, destUri, {
      signal: attemptController.signal,
      onProgress: (progress) => {
        resetTimer();
        onProgress(progress);
      },
    });
  } catch (error) {
    if (parentSignal.aborted) {
      throw new ModelDownloadCanceledError();
    }
    if (stalled) {
      throw new ModelDownloadError("network", "Download stalled");
    }
    throw error;
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
    parentSignal.removeEventListener("abort", onParentAbort);
  }
}

export type DownloadVoiceModelOptions = {
  mirrors?: readonly ModelMirror[];
  adapter?: ModelStorageAdapter;
  signal?: AbortSignal;
  stallTimeoutMs?: number;
  probeOptions?: MirrorProbeOptions;
  onStateChange?: (state: ModelDownloadState) => void;
};

/**
 * Probes domestic + international mirrors, downloads the fastest reachable one
 * into an isolated `.tmp-<id>` directory with stall detection and automatic
 * mirror fallback, verifies exact file sizes, then atomically moves into place.
 */
export async function downloadVoiceModel(
  options: DownloadVoiceModelOptions = {},
): Promise<InstalledModelInfo> {
  const adapter = options.adapter ?? getDefaultAdapter();
  const mirrors = options.mirrors ?? DEFAULT_MODEL_MIRRORS;
  const stallTimeoutMs = options.stallTimeoutMs ?? DOWNLOAD_STALL_TIMEOUT_MS;
  const emit = options.onStateChange ?? (() => {});
  const parentController = new AbortController();
  const onCallerAbort = () => parentController.abort();

  if (options.signal) {
    if (options.signal.aborted) {
      emit({ phase: "canceled" });
      throw new ModelDownloadCanceledError();
    }
    options.signal.addEventListener("abort", onCallerAbort, { once: true });
  }

  const dirUri = adapter.getModelDirUri();
  const tmpDirUri = adapter.joinPath(dirUri, `.tmp-${createRunId()}`);

  try {
    emit({ phase: "probing" });
    const { ordered } = await selectMirrorOrder(mirrors, {
      ...options.probeOptions,
      signal: parentController.signal,
    });
    if (parentController.signal.aborted) {
      throw new ModelDownloadCanceledError();
    }

    adapter.ensureDir(dirUri);
    let lastError: ModelDownloadError = new ModelDownloadError("network");

    for (const mirror of ordered) {
      if (parentController.signal.aborted) {
        throw new ModelDownloadCanceledError();
      }

      // Fresh isolated temp workspace per mirror attempt.
      adapter.deletePath(tmpDirUri);
      adapter.ensureDir(tmpDirUri);

      try {
        let stagedModelUri: string;
        let stagedTokensUri: string;

        if (mirror.kind === "files") {
          const tokensTmpUri = adapter.joinPath(
            tmpDirUri,
            `${TOKENS_FILE_NAME}.tmp`,
          );
          const modelTmpUri = adapter.joinPath(
            tmpDirUri,
            `${MODEL_FILE_NAME}.tmp`,
          );

          emit({
            phase: "downloading",
            mirror,
            bytesWritten: 0,
            totalBytes: TOTAL_MODEL_BYTES,
            fileLabel: TOKENS_FILE_NAME,
          });
          await downloadWithStallWatchdog(
            adapter,
            mirror.files.tokensUrl,
            tokensTmpUri,
            parentController.signal,
            stallTimeoutMs,
            ({ bytesWritten }) => {
              emit({
                phase: "downloading",
                mirror,
                bytesWritten,
                totalBytes: TOTAL_MODEL_BYTES,
                fileLabel: TOKENS_FILE_NAME,
              });
            },
          );
          if (adapter.fileSize(tokensTmpUri) !== mirror.files.tokensSize) {
            throw new ModelDownloadError("integrity");
          }

          emit({
            phase: "downloading",
            mirror,
            bytesWritten: mirror.files.tokensSize,
            totalBytes: TOTAL_MODEL_BYTES,
            fileLabel: MODEL_FILE_NAME,
          });
          await downloadWithStallWatchdog(
            adapter,
            mirror.files.modelUrl,
            modelTmpUri,
            parentController.signal,
            stallTimeoutMs,
            ({ bytesWritten }) => {
              emit({
                phase: "downloading",
                mirror,
                bytesWritten: mirror.files.tokensSize + bytesWritten,
                totalBytes: TOTAL_MODEL_BYTES,
                fileLabel: MODEL_FILE_NAME,
              });
            },
          );
          stagedTokensUri = tokensTmpUri;
          stagedModelUri = modelTmpUri;
        } else {
          const archiveTmpUri = adapter.joinPath(
            tmpDirUri,
            `${ARCHIVE_FILE_NAME}.tmp`,
          );
          const extractedDirUri = adapter.joinPath(tmpDirUri, "extracted");

          emit({
            phase: "downloading",
            mirror,
            bytesWritten: 0,
            totalBytes: mirror.archiveSize,
            fileLabel: ARCHIVE_FILE_NAME,
          });
          await downloadWithStallWatchdog(
            adapter,
            mirror.archiveUrl,
            archiveTmpUri,
            parentController.signal,
            stallTimeoutMs,
            ({ bytesWritten, totalBytes }) => {
              emit({
                phase: "downloading",
                mirror,
                bytesWritten,
                totalBytes: totalBytes > 0 ? totalBytes : mirror.archiveSize,
                fileLabel: ARCHIVE_FILE_NAME,
              });
            },
          );
          if (parentController.signal.aborted) {
            throw new ModelDownloadCanceledError();
          }
          emit({ phase: "extracting", mirror });
          try {
            await adapter.extractArchive(archiveTmpUri, extractedDirUri);
          } catch (error) {
            if (isAbortError(error)) throw error;
            throw new ModelDownloadError("extract");
          }
          stagedModelUri = adapter.joinPath(extractedDirUri, MODEL_FILE_NAME);
          stagedTokensUri = adapter.joinPath(extractedDirUri, TOKENS_FILE_NAME);
        }

        emit({ phase: "verifying" });
        const modelOk =
          adapter.fileExists(stagedModelUri) &&
          adapter.fileSize(stagedModelUri) === MODEL_FILE_SIZE;
        const tokensOk =
          adapter.fileExists(stagedTokensUri) &&
          adapter.fileSize(stagedTokensUri) === TOKENS_FILE_SIZE;
        if (!modelOk || !tokensOk) {
          throw new ModelDownloadError("integrity");
        }

        // Atomic commit: release any loaded recognizer before replacing model files.
        await adapter.releaseRecognizer();
        const finalModelUri = adapter.joinPath(dirUri, MODEL_FILE_NAME);
        const finalTokensUri = adapter.joinPath(dirUri, TOKENS_FILE_NAME);
        adapter.moveFile(stagedTokensUri, finalTokensUri);
        adapter.moveFile(stagedModelUri, finalModelUri);

        const info: InstalledModelInfo = {
          installed: true,
          dirUri,
          diskUsageBytes: TOTAL_MODEL_BYTES,
        };
        emit({
          phase: "ready",
          dirUri: info.dirUri,
          diskUsageBytes: info.diskUsageBytes,
        });
        return info;
      } catch (error) {
        if (isAbortError(error) || parentController.signal.aborted) {
          throw new ModelDownloadCanceledError();
        }
        lastError =
          error instanceof ModelDownloadError
            ? error
            : new ModelDownloadError("network");
        // Continue to next mirror on network/integrity/extract error.
      }
    }

    emit({
      phase: "error",
      code: lastError.code,
      message: lastError.message,
    });
    throw lastError;
  } catch (error) {
    if (isAbortError(error) || parentController.signal.aborted) {
      emit({ phase: "canceled" });
      throw new ModelDownloadCanceledError();
    }
    if (error instanceof ModelDownloadError) {
      throw error;
    }
    const wrapped = new ModelDownloadError("unknown");
    emit({ phase: "error", code: wrapped.code, message: wrapped.message });
    throw wrapped;
  } finally {
    options.signal?.removeEventListener("abort", onCallerAbort);
    adapter.deletePath(tmpDirUri);
  }
}

export function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
