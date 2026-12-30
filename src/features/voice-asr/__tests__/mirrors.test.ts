import {
  DEFAULT_MODEL_MIRRORS,
  probeAllMirrors,
  probeMirror,
  selectMirrorOrder,
  type ModelMirror,
} from "../mirrors";

function makeMirror(id: string, region: "cn" | "global"): ModelMirror {
  return {
    id,
    region,
    label: region === "cn" ? "国内镜像" : "国际镜像",
    displayName: id,
    kind: "files",
    probeUrl: `https://${id}.example.com/tokens.txt`,
    files: {
      modelUrl: `https://${id}.example.com/model.int8.onnx`,
      modelSize: 100,
      modelFileName: "model.int8.onnx",
      tokensUrl: `https://${id}.example.com/tokens.txt`,
      tokensSize: 10,
      tokensFileName: "tokens.txt",
    },
  };
}

describe("voice-asr mirrors", () => {
  it("never uses api.github.com and includes both mainland and global mirrors", () => {
    const regions = new Set(DEFAULT_MODEL_MIRRORS.map((m) => m.region));
    expect(regions).toEqual(new Set(["cn", "global"]));
    for (const mirror of DEFAULT_MODEL_MIRRORS) {
      expect(mirror.probeUrl).not.toContain("api.github.com");
      if (mirror.kind === "files") {
        expect(mirror.files.modelUrl).not.toContain("api.github.com");
        expect(mirror.files.tokensUrl).not.toContain("api.github.com");
      } else {
        expect(mirror.archiveUrl).not.toContain("api.github.com");
      }
    }
  });

  it("probes mirrors with HEAD and sorts reachable mirrors fastest-first", async () => {
    const cnSlow = makeMirror("cn-slow", "cn");
    const globalFast = makeMirror("global-fast", "global");
    const cnDown = makeMirror("cn-down", "cn");

    const latencies: Record<string, number> = {
      [cnSlow.probeUrl]: 65,
      [globalFast.probeUrl]: 5,
    };

    const fetchImpl = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method).toBe("HEAD");
      const url = String(input);
      if (url === cnDown.probeUrl) {
        return { status: 403 } as Response;
      }
      await new Promise((resolve) => setTimeout(resolve, latencies[url] ?? 20));
      return { status: 200 } as Response;
    }) as unknown as typeof fetch;

    const results = await probeAllMirrors([cnSlow, globalFast, cnDown], {
      fetchImpl,
      timeoutMs: 1000,
    });

    expect(results.map((r) => r.mirror.id)).toEqual([
      "global-fast",
      "cn-slow",
      "cn-down",
    ]);
    expect(results[0].ok).toBe(true);
    expect(results[1].ok).toBe(true);
    expect(results[2].ok).toBe(false);
    expect(results[2].status).toBe(403);
  });

  it("treats 302 redirects as reachable during HEAD probing", async () => {
    const mirror = makeMirror("redirect", "global");
    const fetchImpl = jest.fn(async () => ({ status: 302 }) as Response) as unknown as typeof fetch;
    const result = await probeMirror(mirror, { fetchImpl });
    expect(result.ok).toBe(true);
    expect(result.status).toBe(302);
  });

  it("times out slow mirrors and keeps unreachable mirrors at the tail for fallback", async () => {
    const hanging = makeMirror("hanging", "cn");
    const healthy = makeMirror("healthy", "global");

    const fetchImpl = jest.fn(
      (input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const url = String(input);
          if (url === healthy.probeUrl) {
            resolve({ status: 200 } as Response);
            return;
          }
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
    ) as unknown as typeof fetch;

    const { ordered, probes } = await selectMirrorOrder([hanging, healthy], {
      fetchImpl,
      timeoutMs: 25,
    });

    expect(ordered.map((m) => m.id)).toEqual(["healthy", "hanging"]);
    expect(probes[1].ok).toBe(false);
    expect(probes[1].error).toBe("timeout");
  });
});
