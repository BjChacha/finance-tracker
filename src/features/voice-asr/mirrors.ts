import {
  ARCHIVE_FILE_SIZE,
  MIRROR_PROBE_TIMEOUT_MS,
  MODEL_FILE_NAME,
  MODEL_FILE_SIZE,
  TOKENS_FILE_NAME,
  TOKENS_FILE_SIZE,
} from "./constants";

export type MirrorRegion = "cn" | "global";

export type ModelMirrorBase = {
  id: string;
  region: MirrorRegion;
  /** Short user-facing label shown in UI badges. */
  label: "国内镜像" | "国际镜像";
  /** Slightly more detailed name for the diagnostics/settings page. */
  displayName: string;
  /** Lightweight URL used for HEAD latency probing. */
  probeUrl: string;
};

export type FilesModelMirror = ModelMirrorBase & {
  kind: "files";
  files: {
    modelUrl: string;
    modelSize: number;
    modelFileName: string;
    tokensUrl: string;
    tokensSize: number;
    tokensFileName: string;
  };
};

export type ArchiveModelMirror = ModelMirrorBase & {
  kind: "archive";
  archiveUrl: string;
  archiveSize: number;
};

export type ModelMirror = FilesModelMirror | ArchiveModelMirror;

const MODELSCOPE_BASE =
  "https://www.modelscope.cn/models/Mr7Cat/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09/resolve/master";
const HF_MIRROR_BASE =
  "https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09/resolve/main";
const HUGGINGFACE_BASE =
  "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09/resolve/main";
const GITHUB_RELEASE_ARCHIVE =
  "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2";

/**
 * Verified multi-region mirrors (mainland China + international).
 * Never uses api.github.com (blocked with 403 on proxy exit IPs).
 */
export const DEFAULT_MODEL_MIRRORS: readonly ModelMirror[] = [
  {
    id: "modelscope",
    region: "cn",
    label: "国内镜像",
    displayName: "国内镜像 A（直连文件）",
    kind: "files",
    probeUrl: `${MODELSCOPE_BASE}/${TOKENS_FILE_NAME}`,
    files: {
      modelUrl: `${MODELSCOPE_BASE}/${MODEL_FILE_NAME}`,
      modelSize: MODEL_FILE_SIZE,
      modelFileName: MODEL_FILE_NAME,
      tokensUrl: `${MODELSCOPE_BASE}/${TOKENS_FILE_NAME}`,
      tokensSize: TOKENS_FILE_SIZE,
      tokensFileName: TOKENS_FILE_NAME,
    },
  },
  {
    id: "hf-mirror",
    region: "cn",
    label: "国内镜像",
    displayName: "国内镜像 B（直连文件）",
    kind: "files",
    probeUrl: `${HF_MIRROR_BASE}/${TOKENS_FILE_NAME}`,
    files: {
      modelUrl: `${HF_MIRROR_BASE}/${MODEL_FILE_NAME}`,
      modelSize: MODEL_FILE_SIZE,
      modelFileName: MODEL_FILE_NAME,
      tokensUrl: `${HF_MIRROR_BASE}/${TOKENS_FILE_NAME}`,
      tokensSize: TOKENS_FILE_SIZE,
      tokensFileName: TOKENS_FILE_NAME,
    },
  },
  {
    id: "github-release",
    region: "global",
    label: "国际镜像",
    displayName: "国际镜像 A（压缩包）",
    kind: "archive",
    probeUrl: GITHUB_RELEASE_ARCHIVE,
    archiveUrl: GITHUB_RELEASE_ARCHIVE,
    archiveSize: ARCHIVE_FILE_SIZE,
  },
  {
    id: "huggingface",
    region: "global",
    label: "国际镜像",
    displayName: "国际镜像 B（直连文件）",
    kind: "files",
    probeUrl: `${HUGGINGFACE_BASE}/${TOKENS_FILE_NAME}`,
    files: {
      modelUrl: `${HUGGINGFACE_BASE}/${MODEL_FILE_NAME}`,
      modelSize: MODEL_FILE_SIZE,
      modelFileName: MODEL_FILE_NAME,
      tokensUrl: `${HUGGINGFACE_BASE}/${TOKENS_FILE_NAME}`,
      tokensSize: TOKENS_FILE_SIZE,
      tokensFileName: TOKENS_FILE_NAME,
    },
  },
];

export type MirrorProbeResult = {
  mirror: ModelMirror;
  ok: boolean;
  latencyMs: number | null;
  status?: number;
  error?: string;
};

export type MirrorProbeOptions = {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  nowImpl?: () => number;
  signal?: AbortSignal;
};

export async function probeMirror(
  mirror: ModelMirror,
  options: MirrorProbeOptions = {},
): Promise<MirrorProbeResult> {
  const timeoutMs = options.timeoutMs ?? MIRROR_PROBE_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowImpl = options.nowImpl ?? Date.now;
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      return { mirror, ok: false, latencyMs: null, error: "aborted" };
    }
    options.signal.addEventListener("abort", onParentAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const startedAt = nowImpl();
  try {
    const response = await fetchImpl(mirror.probeUrl, {
      method: "HEAD",
      signal: controller.signal,
    });
    const latencyMs = Math.max(0, nowImpl() - startedAt);
    const ok = response.status >= 200 && response.status < 400;
    return {
      mirror,
      ok,
      latencyMs: ok ? latencyMs : null,
      status: response.status,
      error: ok ? undefined : `HTTP ${response.status}`,
    };
  } catch (error) {
    return {
      mirror,
      ok: false,
      latencyMs: null,
      error: timedOut
        ? "timeout"
        : error instanceof Error
          ? error.message
          : "network_error",
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onParentAbort);
  }
}

export async function probeAllMirrors(
  mirrors: readonly ModelMirror[] = DEFAULT_MODEL_MIRRORS,
  options: MirrorProbeOptions = {},
): Promise<MirrorProbeResult[]> {
  const results = await Promise.all(
    mirrors.map((mirror) => probeMirror(mirror, options)),
  );
  return [...results].sort((a, b) => {
    if (a.ok && !b.ok) return -1;
    if (!a.ok && b.ok) return 1;
    if (a.ok && b.ok) {
      return (a.latencyMs ?? Infinity) - (b.latencyMs ?? Infinity);
    }
    return 0;
  });
}

/**
 * Races HEAD probes across all mirrors and returns an ordered fallback list:
 * fastest reachable mirrors first, followed by unreachable ones (in case a CDN
 * blocks HEAD while still allowing GET).
 */
export async function selectMirrorOrder(
  mirrors: readonly ModelMirror[] = DEFAULT_MODEL_MIRRORS,
  options: MirrorProbeOptions = {},
): Promise<{ ordered: ModelMirror[]; probes: MirrorProbeResult[] }> {
  const probes = await probeAllMirrors(mirrors, options);
  return {
    ordered: probes.map((item) => item.mirror),
    probes,
  };
}
