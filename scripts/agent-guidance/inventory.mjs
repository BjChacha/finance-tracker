// Discovers every agent-facing artifact in the repository and tags it with
// tool/category, size, hash, and whether Trellis manages the file from a
// template hash. Keeps vendor research evidence and local scratch dirs out.
import crypto from "node:crypto";
import path from "node:path";
import { isIgnoredPath } from "./repo-view.mjs";

export const CATEGORY_LABELS = {
  "root-instructions": "Root instructions (AGENTS/CLAUDE/GEMINI)",
  claude: "Claude Code (.claude/*)",
  codex: "Codex (.codex/*)",
  opencode: "OpenCode (opencode.json/.opencode/*)",
  pi: "Pi (.pi-lens.json/.pi/*)",
  cursor: "Cursor (.cursor/*, .cursorrules)",
  github: "GitHub Copilot (.github/*)",
  trellis: "Trellis (.trellis/*)",
  docs: "Architecture/spec docs (docs/, e2e/, scripts READMEs)",
};

const PATTERNS = [
  { category: "root-instructions", kind: "instructions", match: (p) => p === "AGENTS.md" },
  { category: "root-instructions", kind: "instructions", match: (p) => p === "CLAUDE.md" },
  { category: "root-instructions", kind: "instructions", match: (p) => p === "GEMINI.md" },
  { category: "root-instructions", kind: "instructions", match: (p) => p.endsWith("/AGENTS.md") },
  { category: "claude", kind: "settings", match: (p) => /^\.claude\/settings(\.local)?\.json$/.test(p) },
  { category: "claude", kind: "agent", match: (p) => /^\.claude\/agents\/.*\.md$/.test(p) },
  { category: "claude", kind: "command", match: (p) => /^\.claude\/commands\/.*\.md$/.test(p) },
  { category: "claude", kind: "skill", match: (p) => /^\.claude\/skills\/.*$/.test(p) },
  { category: "claude", kind: "hook", match: (p) => /^\.claude\/hooks\/.*\.py$/.test(p) },
  { category: "claude", kind: "plan", match: (p) => /^\.claude\/plans\/.*\.md$/.test(p) },
  { category: "codex", kind: "agent", match: (p) => /^\.codex\/agents\/.*\.toml$/.test(p) },
  { category: "codex", kind: "settings", match: (p) => /^\.codex\/config\.toml$/.test(p) },
  { category: "opencode", kind: "settings", match: (p) => /^opencode\.jsonc?$/.test(p) },
  { category: "opencode", kind: "settings", match: (p) => /^\.opencode\/.*$/.test(p) },
  { category: "pi", kind: "settings", match: (p) => p === ".pi-lens.json" },
  { category: "pi", kind: "settings", match: (p) => /^\.pi\/.*$/.test(p) },
  { category: "cursor", kind: "rule", match: (p) => /^\.cursor\/rules\/.*\.mdc$/.test(p) },
  { category: "cursor", kind: "rule", match: (p) => p === ".cursorrules" },
  { category: "github", kind: "instructions", match: (p) => /^\.github\/copilot-instructions\.md$/.test(p) },
  { category: "github", kind: "instructions", match: (p) => /^\.github\/copilot\/.*$/.test(p) },
  { category: "trellis", kind: "workflow", match: (p) => p === ".trellis/workflow.md" },
  { category: "trellis", kind: "settings", match: (p) => p === ".trellis/config.yaml" },
  { category: "trellis", kind: "agent", match: (p) => /^\.trellis\/agents\/.*\.md$/.test(p) },
  { category: "trellis", kind: "spec", match: (p) => /^\.trellis\/spec\/.*\.md$/.test(p) },
  { category: "trellis", kind: "memory", match: (p) => /^\.trellis\/workspace\/.*\.md$/.test(p) },
  { category: "trellis", kind: "task", match: (p) => /^\.trellis\/tasks\/.*\.md$/.test(p) },
  { category: "docs", kind: "architecture", match: (p) => /^docs\/[^/]+\.md$/.test(p) },
  { category: "docs", kind: "spec", match: (p) => /^docs\/superpowers\/specs\/.*\.md$/.test(p) },
  { category: "docs", kind: "readme", match: (p) => p === "e2e/README.md" },
  { category: "docs", kind: "readme", match: (p) => /^scripts\/(?:.*\/)?README\.md$/.test(p) },
];

function sha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

export function loadTemplateHashes(view) {
  try {
    const parsed = JSON.parse(view.read(".trellis/.template-hashes.json") ?? "{}");
    return parsed.hashes ?? {};
  } catch {
    return {};
  }
}

export function classifyPath(rel) {
  for (const rule of PATTERNS) {
    if (rule.match(rel)) return { category: rule.category, kind: rule.kind };
  }
  return null;
}

export function discoverArtifacts(view) {
  const templateHashes = loadTemplateHashes(view);
  const entries = [];
  for (const rel of view.listFiles("")) {
    if (isIgnoredPath(rel)) continue;
    const cls = classifyPath(rel);
    if (!cls) continue;
    const content = view.read(rel);
    if (content === null) continue;
    const hash = sha256(content);
    const expected = templateHashes[rel];
    const managed =
      expected === undefined
        ? "project"
        : expected === hash
          ? "trellis-template"
          : "trellis-template-modified";
    entries.push({
      path: rel,
      category: cls.category,
      kind: cls.kind,
      bytes: Buffer.byteLength(content, "utf8"),
      lines: content.length === 0 ? 0 : content.replace(/\r\n/g, "\n").split("\n").length,
      hash,
      managed,
    });
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

export function summarizeArtifacts(entries) {
  const summary = {};
  for (const entry of entries) {
    const bucket = (summary[entry.category] ??= {
      files: 0,
      bytes: 0,
      lines: 0,
      projectFiles: 0,
      projectBytes: 0,
      managedFiles: 0,
    });
    bucket.files += 1;
    bucket.bytes += entry.bytes;
    bucket.lines += entry.lines;
    if (entry.managed === "project") {
      bucket.projectFiles += 1;
      bucket.projectBytes += entry.bytes;
    } else {
      bucket.managedFiles += 1;
    }
  }
  return summary;
}

export function rootDirFrom(importMetaUrl) {
  return path.resolve(path.dirname(new URL(importMetaUrl).pathname), "..", "..");
}
