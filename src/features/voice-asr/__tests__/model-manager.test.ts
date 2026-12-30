import {
  ARCHIVE_FILE_SIZE,
  MODEL_FILE_NAME,
  MODEL_FILE_SIZE,
  TOKENS_FILE_NAME,
  TOKENS_FILE_SIZE,
  TOTAL_MODEL_BYTES,
} from "../constants";
import type { ModelMirror } from "../mirrors";
import {
  ModelDownloadCanceledError,
  ModelDownloadError,
  deleteInstalledModel,
  downloadVoiceModel,
  formatBytesMb,
  getInstalledModelInfo,
  type ModelDownloadState,
  type ModelStorageAdapter,
} from "../model-manager";

function createMemoryStorage() {
  const files = new Map<string, number>();
  const dirs = new Set<string>();
  const dirUri = "file:///doc/asr-models/sense-voice-small-int8";
  const releaseRecognizer = jest.fn(async () => {});
  const extractArchive = jest.fn(async () => {});

  const adapter: ModelStorageAdapter = {
    getModelDirUri: () => dirUri,
    joinPath: (parent, child) =>
      `${parent.replace(/\/$/, "")}/${child.replace(/^\//, "")}`,
    fileExists: (uri) => files.has(uri),
    fileSize: (uri) => files.get(uri) ?? 0,
    ensureDir: (uri) => {
      dirs.add(uri);
    },
    deletePath: (uri) => {
      files.delete(uri);
      dirs.delete(uri);
      const prefix = `${uri.replace(/\/$/, "")}/`;
      for (const key of [...files.keys()]) {
        if (key.startsWith(prefix)) files.delete(key);
      }
      for (const key of [...dirs]) {
        if (key.startsWith(prefix)) dirs.delete(key);
      }
    },
    moveFile: (fromUri, toUri) => {
      const size = files.get(fromUri);
      if (size === undefined) throw new Error(`Missing source: ${fromUri}`);
      files.delete(fromUri);
      files.set(toUri, size);
    },
    downloadFile: jest.fn(async () => {}),
    extractArchive,
    releaseRecognizer,
  };

  return { adapter, files, dirs, dirUri, releaseRecognizer, extractArchive };
}

function filesMirror(id: string): ModelMirror {
  return {
    id,
    region: id.startsWith("cn") ? "cn" : "global",
    label: id.startsWith("cn") ? "国内镜像" : "国际镜像",
    displayName: id,
    kind: "files",
    probeUrl: `https://${id}.example.com/${TOKENS_FILE_NAME}`,
    files: {
      modelUrl: `https://${id}.example.com/${MODEL_FILE_NAME}`,
      modelSize: MODEL_FILE_SIZE,
      modelFileName: MODEL_FILE_NAME,
      tokensUrl: `https://${id}.example.com/${TOKENS_FILE_NAME}`,
      tokensSize: TOKENS_FILE_SIZE,
      tokensFileName: TOKENS_FILE_NAME,
    },
  };
}

function archiveMirror(id: string): ModelMirror {
  return {
    id,
    region: "global",
    label: "国际镜像",
    displayName: id,
    kind: "archive",
    probeUrl: `https://${id}.example.com/archive.tar.bz2`,
    archiveUrl: `https://${id}.example.com/archive.tar.bz2`,
    archiveSize: ARCHIVE_FILE_SIZE,
  };
}

const okFetch = jest.fn(async () => ({ status: 200 }) as Response) as unknown as typeof fetch;

describe("voice-asr model-manager", () => {
  it("reports missing model when either file is missing or wrong size", () => {
    const { adapter, files, dirUri } = createMemoryStorage();
    expect(getInstalledModelInfo(adapter)).toBeNull();

    files.set(`${dirUri}/${MODEL_FILE_NAME}`, MODEL_FILE_SIZE);
    expect(getInstalledModelInfo(adapter)).toBeNull();

    files.set(`${dirUri}/${TOKENS_FILE_NAME}`, 123);
    expect(getInstalledModelInfo(adapter)).toBeNull();

    files.set(`${dirUri}/${TOKENS_FILE_NAME}`, TOKENS_FILE_SIZE);
    expect(getInstalledModelInfo(adapter)).toEqual({
      installed: true,
      dirUri,
      diskUsageBytes: TOTAL_MODEL_BYTES,
    });
  });

  it("downloads files into tmp workspace, verifies sizes, commits atomically, and cleans tmp", async () => {
    const { adapter, files, dirUri, releaseRecognizer } = createMemoryStorage();
    const m = filesMirror("cn-ok");
    const states: ModelDownloadState[] = [];

    (adapter.downloadFile as jest.Mock).mockImplementation(
      async (url, destUri, opts) => {
        if (url.endsWith(TOKENS_FILE_NAME)) {
          opts.onProgress({ bytesWritten: TOKENS_FILE_SIZE, totalBytes: TOKENS_FILE_SIZE });
          files.set(destUri, TOKENS_FILE_SIZE);
        } else {
          opts.onProgress({ bytesWritten: 1000, totalBytes: MODEL_FILE_SIZE });
          opts.onProgress({ bytesWritten: MODEL_FILE_SIZE, totalBytes: MODEL_FILE_SIZE });
          files.set(destUri, MODEL_FILE_SIZE);
        }
      },
    );

    const info = await downloadVoiceModel({
      adapter,
      mirrors: [m],
      probeOptions: { fetchImpl: okFetch },
      onStateChange: (s) => states.push(s),
    });

    expect(info.installed).toBe(true);
    expect(info.diskUsageBytes).toBe(TOTAL_MODEL_BYTES);
    expect(releaseRecognizer).toHaveBeenCalledTimes(1);
    expect(getInstalledModelInfo(adapter)?.installed).toBe(true);
    expect([...files.keys()].some((k) => k.includes(".tmp-"))).toBe(false);
    expect(states[0].phase).toBe("probing");
    expect(states.at(-1)?.phase).toBe("ready");
    expect(files.has(`${dirUri}/${MODEL_FILE_NAME}`)).toBe(true);
  });

  it("falls back to the next mirror on network error, integrity mismatch, and stall timeout", async () => {
    const { adapter, files } = createMemoryStorage();
    const badNet = filesMirror("cn-net");
    const badSize = filesMirror("cn-size");
    const stalled = filesMirror("global-stall");
    const goodArchive = archiveMirror("global-archive");

    (adapter.downloadFile as jest.Mock).mockImplementation(
      (url, destUri, opts) =>
        new Promise<void>((resolve, reject) => {
          if (url.includes("cn-net")) {
            reject(new Error("connection reset"));
            return;
          }
          if (url.includes("cn-size")) {
            files.set(destUri, TOKENS_FILE_SIZE - 5);
            resolve();
            return;
          }
          if (url.includes("global-stall")) {
            opts.signal.addEventListener("abort", () => {
              const err = new Error("Aborted");
              err.name = "AbortError";
              reject(err);
            });
            return;
          }
          files.set(destUri, ARCHIVE_FILE_SIZE);
          resolve();
        }),
    );

    (adapter.extractArchive as jest.Mock).mockImplementation(
      async (_archiveUri: string, destDirUri: string) => {
        files.set(`${destDirUri}/${MODEL_FILE_NAME}`, MODEL_FILE_SIZE);
        files.set(`${destDirUri}/${TOKENS_FILE_NAME}`, TOKENS_FILE_SIZE);
      },
    );

    const info = await downloadVoiceModel({
      adapter,
      mirrors: [badNet, badSize, stalled, goodArchive],
      stallTimeoutMs: 25,
      probeOptions: { fetchImpl: okFetch },
    });

    expect(info.installed).toBe(true);
    expect(adapter.extractArchive).toHaveBeenCalledTimes(1);
    expect([...files.keys()].some((k) => k.includes(".tmp-"))).toBe(false);
  });

  it("throws ModelDownloadError and cleans temp files when every mirror fails", async () => {
    const { adapter, files } = createMemoryStorage();
    const bad = filesMirror("cn-bad");

    (adapter.downloadFile as jest.Mock).mockImplementation(async (_url, destUri) => {
      files.set(destUri, 999);
      throw new Error("offline");
    });

    const states: ModelDownloadState[] = [];
    await expect(
      downloadVoiceModel({
        adapter,
        mirrors: [bad],
        probeOptions: { fetchImpl: okFetch },
        onStateChange: (s) => states.push(s),
      }),
    ).rejects.toBeInstanceOf(ModelDownloadError);

    expect(getInstalledModelInfo(adapter)).toBeNull();
    expect([...files.keys()].some((k) => k.includes(".tmp-"))).toBe(false);
    expect(states.at(-1)?.phase).toBe("error");
  });

  it("cancels cleanly and leaves no temp artifacts", async () => {
    const { adapter, files } = createMemoryStorage();
    const m = filesMirror("cn-cancel");
    const controller = new AbortController();

    (adapter.downloadFile as jest.Mock).mockImplementation(
      (_url, destUri, opts) =>
        new Promise<void>((_resolve, reject) => {
          files.set(destUri, 123);
          opts.signal.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
          setTimeout(() => controller.abort(), 10);
        }),
    );

    const states: ModelDownloadState[] = [];
    await expect(
      downloadVoiceModel({
        adapter,
        mirrors: [m],
        signal: controller.signal,
        probeOptions: { fetchImpl: okFetch },
        onStateChange: (s) => states.push(s),
      }),
    ).rejects.toBeInstanceOf(ModelDownloadCanceledError);

    expect([...files.keys()].some((k) => k.includes(".tmp-"))).toBe(false);
    expect(states.at(-1)?.phase).toBe("canceled");
  });

  it("releases recognizer before deleting model directory", async () => {
    const { adapter, files, dirUri, releaseRecognizer } = createMemoryStorage();
    const callOrder: string[] = [];
    releaseRecognizer.mockImplementation(async () => {
      callOrder.push("release");
    });
    const origDelete = adapter.deletePath;
    adapter.deletePath = (uri) => {
      callOrder.push("delete");
      origDelete(uri);
    };
    files.set(`${dirUri}/${MODEL_FILE_NAME}`, MODEL_FILE_SIZE);
    files.set(`${dirUri}/${TOKENS_FILE_NAME}`, TOKENS_FILE_SIZE);

    await deleteInstalledModel(adapter);
    expect(callOrder).toEqual(["release", "delete"]);
    expect(getInstalledModelInfo(adapter)).toBeNull();
  });

  it("formats byte sizes in MB", () => {
    expect(formatBytesMb(0)).toBe("0 MB");
    expect(formatBytesMb(MODEL_FILE_SIZE)).toBe("226.1 MB");
  });
});
