import LocalAsrModule, {
  type LocalAsrLevelEvent,
  type LocalAsrMaxDurationEvent,
  type LocalAsrSilentAudioEvent,
  type LocalAsrTranscribeResult,
} from "../../../modules/local-asr/src/LocalAsrModule";

export type {
  LocalAsrLevelEvent,
  LocalAsrMaxDurationEvent,
  LocalAsrSilentAudioEvent,
  LocalAsrTranscribeResult,
};

export type LocalAsrEventHandlers = {
  onLevel?: (event: LocalAsrLevelEvent) => void;
  onSilentAudio?: (event: LocalAsrSilentAudioEvent) => void;
  onMaxDuration?: (event: LocalAsrMaxDurationEvent) => void;
};

export function isLocalAsrSupported(): boolean {
  if (!LocalAsrModule) return false;
  try {
    return LocalAsrModule.isSupported();
  } catch {
    return false;
  }
}

function requireModule() {
  if (!LocalAsrModule) {
    const err = new Error("Local ASR native module is unavailable") as Error & {
      code?: string;
    };
    err.code = "unsupported";
    throw err;
  }
  return LocalAsrModule;
}

export async function prepareLocalAsr(
  modelDir: string,
  language = "zh",
): Promise<void> {
  if (!LocalAsrModule) return;
  await LocalAsrModule.prepare(modelDir, language);
}

export async function releaseLocalAsr(): Promise<void> {
  if (!LocalAsrModule) return;
  try {
    await LocalAsrModule.release();
  } catch {
    // Best-effort release during teardown
  }
}

export async function startLocalRecording(): Promise<void> {
  await requireModule().startRecording();
}

export async function stopAndTranscribeLocal(
  modelDir: string,
  language = "zh",
): Promise<LocalAsrTranscribeResult> {
  return requireModule().stopAndTranscribe(modelDir, language);
}

export async function cancelLocalRecording(): Promise<void> {
  if (!LocalAsrModule) return;
  try {
    await LocalAsrModule.cancelRecording();
  } catch {
    // Best-effort cancel
  }
}

export async function extractLocalArchive(
  archivePath: string,
  destDir: string,
): Promise<void> {
  await requireModule().extractArchive(archivePath, destDir);
}

export function subscribeLocalAsrEvents(handlers: LocalAsrEventHandlers): {
  remove: () => void;
} {
  if (!LocalAsrModule) {
    return { remove: () => {} };
  }
  const subscriptions: Array<{ remove: () => void }> = [];
  if (handlers.onLevel) {
    subscriptions.push(LocalAsrModule.addListener("onLevel", handlers.onLevel));
  }
  if (handlers.onSilentAudio) {
    subscriptions.push(
      LocalAsrModule.addListener("onSilentAudio", handlers.onSilentAudio),
    );
  }
  if (handlers.onMaxDuration) {
    subscriptions.push(
      LocalAsrModule.addListener("onMaxDuration", handlers.onMaxDuration),
    );
  }
  return {
    remove: () => {
      for (const sub of subscriptions) {
        sub.remove();
      }
    },
  };
}

export function extractErrorCode(error: unknown): string | null {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return null;
}
