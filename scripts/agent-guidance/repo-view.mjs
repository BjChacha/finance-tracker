// Read-only repository overlay used by the agent-guidance audit, lint gate,
// and mutation/ablation harness. Overrides let tests inject virtual file
// contents without touching the working tree.
import fs from "node:fs";
import path from "node:path";

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  ".expo",
  ".jest-cache",
  ".tmp",
  ".planning",
  ".superpowers",
  ".zcode",
  ".acl-recovery",
  ".ruff_cache",
  "artifacts",
  "build",
  "dist",
  "android",
  "ios",
  "import_example",
  "__pycache__",
]);

export function toPosix(value) {
  return value.split(path.sep).join("/").replace(/^\.\//, "");
}

function normalizeRel(rel) {
  return toPosix(rel).replace(/^\/+/, "").replace(/\/+$/, "");
}

export function createRepoView(root, overrides = {}) {
  const virtual = new Map(
    Object.entries(overrides).map(([key, value]) => [normalizeRel(key), value]),
  );

  function abs(rel) {
    return path.join(root, rel);
  }

  function exists(rel) {
    const key = normalizeRel(rel);
    if (virtual.has(key)) return virtual.get(key) !== null && virtual.get(key) !== undefined;
    try {
      return fs.existsSync(abs(key));
    } catch {
      return false;
    }
  }

  function read(rel) {
    const key = normalizeRel(rel);
    if (virtual.has(key)) {
      const value = virtual.get(key);
      return value === null || value === undefined ? null : String(value);
    }
    try {
      return fs.readFileSync(abs(key), "utf8");
    } catch {
      return null;
    }
  }

  function readJson(rel) {
    const text = read(rel);
    if (text === null) return null;
    return JSON.parse(text);
  }

  function listFiles(dir, options = {}) {
    const base = normalizeRel(dir);
    const recursive = options.recursive !== false;
    const allowIgnored = options.allowIgnored === true;
    const results = new Set();

    function walk(relDir) {
      let entries = [];
      try {
        entries = fs.readdirSync(abs(relDir), { withFileTypes: true });
      } catch {
        entries = [];
      }
      for (const entry of entries) {
        const childRel = relDir ? `${relDir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if ((IGNORED_DIRS.has(entry.name) && !allowIgnored) || !recursive) continue;
          walk(childRel);
        } else if (entry.isFile()) {
          results.add(childRel);
        }
      }
    }

    if (exists(base)) {
      try {
        const stat = fs.statSync(abs(base));
        if (stat.isFile()) results.add(base);
        else walk(base);
      } catch {
        // Virtual-only directory; entries are merged below.
      }
    }
    for (const key of virtual.keys()) {
      if (key === base || key.startsWith(`${base}/`)) {
        if (recursive || key.slice(base.length + 1).indexOf("/") === -1) {
          results.add(key);
        }
      }
    }
    return [...results].sort();
  }

  return { root, virtual, exists, read, readJson, listFiles };
}

export function isIgnoredPath(rel) {
  const parts = normalizeRel(rel).split("/");
  if (parts.some((part) => IGNORED_DIRS.has(part))) return true;
  if (parts[0] === ".claude" && parts[1] === "settings.local.json") return true;
  if (parts[0] === "docs" && parts[1] === "research") return true;
  if (parts[0] === "scripts" && parts[1] === "natural-language") return true;
  if (parts[0] === "design" && parts[1]?.startsWith("icon-candidates")) return true;
  return false;
}

export function normalizePath(rel) {
  return normalizeRel(rel);
}
