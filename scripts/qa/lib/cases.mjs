// Case library loading, JSON Schema validation and deterministic filtering.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../package.json", import.meta.url));
const YAML = require("yaml");
const Ajv2020 = require("ajv/dist/2020").default;

function findYamlFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...findYamlFiles(full));
    else if (entry.name.endsWith(".yaml") || entry.name.endsWith(".yml")) out.push(full);
  }
  return out;
}

export function loadCaseLibrary(repoRoot) {
  const qaRoot = path.join(repoRoot, "docs", "qa");
  const schema = JSON.parse(fs.readFileSync(path.join(qaRoot, "schema", "case.schema.json"), "utf8"));
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  const coverage = YAML.parse(fs.readFileSync(path.join(qaRoot, "coverage.yaml"), "utf8"));
  const casesDir = path.join(qaRoot, "cases");
  const seen = new Map();
  const errors = [];
  const cases = [];
  for (const file of findYamlFiles(casesDir)) {
    let doc;
    try {
      doc = YAML.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
      errors.push(`${path.relative(repoRoot, file)}: YAML parse error: ${error.message}`);
      continue;
    }
    if (!validate(doc)) {
      errors.push(
        `${path.relative(repoRoot, file)}: ${JSON.stringify(validate.errors?.slice(0, 4))}`,
      );
      continue;
    }
    if (seen.has(doc.id)) {
      errors.push(`${path.relative(repoRoot, file)}: duplicate id ${doc.id} (also ${seen.get(doc.id)})`);
      continue;
    }
    seen.set(doc.id, path.relative(repoRoot, file));
    cases.push({
      doc,
      id: doc.id,
      file,
      relFile: path.relative(repoRoot, file),
    });
  }
  const moduleOrder = new Map(
    (coverage.modules ?? []).map((mod, index) => [mod.id ?? mod.module ?? mod.name, index]),
  );
  cases.sort((a, b) => {
    const ma = moduleOrder.get(a.doc.module) ?? 999;
    const mb = moduleOrder.get(b.doc.module) ?? 999;
    if (ma !== mb) return ma - mb;
    return a.id.localeCompare(b.id);
  });
  return { cases, coverage, errors, qaRoot };
}

function splitList(value) {
  const list = Array.isArray(value) ? value : value ? String(value).split(",") : [];
  const cleaned = list.map((s) => String(s).trim()).filter(Boolean);
  return cleaned.length ? new Set(cleaned) : null;
}

export function filterCases(cases, options = {}) {
  const modules = splitList(options.modules);
  const priorities = splitList(options.priorities);
  const types = splitList(options.types);
  const ids = splitList(options.ids);
  const tags = splitList(options.tags);
  const device = options.device ?? "emulator";
  return cases.filter(({ doc }) => {
    if (modules && !modules.has(doc.module)) return false;
    if (priorities && !priorities.has(doc.priority)) return false;
    if (types && !types.has(doc.type)) return false;
    if (ids && !ids.has(doc.id)) return false;
    if (tags && !(doc.tags ?? []).some((tag) => tags.has(tag))) return false;
    if (device === "emulator" && doc.device !== "emulator") return false;
    if (device === "real-device" && doc.device !== "real-device") return false;
    return true;
  });
}

export function selectCases(library, options = {}) {
  const matching = filterCases(library.cases, options);
  return {
    selected: matching,
    errors: library.errors,
  };
}
