#!/usr/bin/env node
// Deterministic, LLM-free UI journey executor for docs/qa/cases/**/*.yaml.
//
// Usage:
//   node scripts/qa/run.mjs --module dashboard --priority P0 --verbose
//   node scripts/qa/run.mjs --case J-DASH-01,J-ADD-02
//   node scripts/qa/run.mjs                     # all emulator cases
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { ensureIme, resolveDevice, screenshotPng, sleep } from "./lib/adb.mjs";
import { executeStep, StepError } from "./lib/actions.mjs";
import { loadCaseLibrary, selectCases } from "./lib/cases.mjs";
import { createFixtureManager } from "./lib/fixtures.mjs";
import { dumpUi } from "./lib/ui.mjs";
import { startUiDaemon, stopUiDaemon } from "./lib/uidump.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");

function parseArgs(argv) {
  const args = {
    modules: [],
    priorities: [],
    types: [],
    ids: [],
    tags: [],
    device: "emulator",
    runId: null,
    verbose: false,
    failFast: false,
    list: false,
    serial: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`missing value for ${token}`);
      return value;
    };
    if (token === "--verbose" || token === "-v") args.verbose = true;
    else if (token === "--fail-fast") args.failFast = true;
    else if (token === "--list") args.list = true;
    else if (token === "--module") args.modules.push(...next().split(","));
    else if (token === "--priority") args.priorities.push(...next().split(","));
    else if (token === "--type") args.types.push(...next().split(","));
    else if (token === "--case") args.ids.push(...next().split(","));
    else if (token === "--tag") args.tags.push(...next().split(","));
    else if (token === "--device") args.device = next();
    else if (token === "--run-id") args.runId = next();
    else if (token === "--serial") args.serial = next();
    else if (token === "--help" || token === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${token}`);
    }
  }
  return args;
}

function printHelp() {
  console.log(`Usage: node scripts/qa/run.mjs [options]

Filters:
  --module dashboard,budgets   module id(s) from docs/qa/coverage.yaml
  --priority P0,P1             priority filter
  --type journey,negative      case type filter
  --case J-DASH-01,J-ADD-02    explicit case ids
  --tag smoke                  tag filter
  --device emulator|all|real-device  default emulator
Run options:
  --run-id <id>                evidence dir under docs/qa/runs/<id> (default timestamp)
  --serial <adb-serial>        pin device (default first online emulator)
  --verbose                    log every step
  --fail-fast                  stop after first failed case
  --list                       validate and print selected cases without running
`);
}

function timestampRunId() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(
    d.getMinutes(),
  )}${pad(d.getSeconds())}`;
}

function nowIso() {
  return new Date().toISOString();
}

function rel(repoRoot, file) {
  return path.relative(repoRoot, file).split(path.sep).join("/");
}

async function saveFailureArtifacts({ dev, caseDir, stepIndex, error, result }) {
  const artifacts = [];
  try {
    const tree = await dumpUi(dev, { timeoutMs: 8000, retries: 1 });
    const xmlFile = path.join(caseDir, `failure-step-${stepIndex + 1}.xml`);
    fs.writeFileSync(xmlFile, tree.xml ?? "", "utf8");
    artifacts.push(path.basename(xmlFile));
    const jsonFile = path.join(caseDir, `failure-step-${stepIndex + 1}.json`);
    const sample = [];
    const seen = new Set();
    for (const node of tree.nodes) {
      if (!node.visible) continue;
      const label = node.text || node.desc || (node.id ? `id:${node.id}` : "");
      if (!label || seen.has(label)) continue;
      seen.add(label);
      sample.push({
        text: node.text,
        desc: node.desc,
        id: node.id,
        class: node.className.split(".").pop(),
        bounds: node.bounds
          ? `[${node.bounds.x1},${node.bounds.y1}][${node.bounds.x2},${node.bounds.y2}]`
          : null,
        clickable: node.clickable,
      });
      if (sample.length >= 120) break;
    }
    fs.writeFileSync(
      jsonFile,
      JSON.stringify(
        {
          case: result.case,
          step_index: stepIndex,
          message: error.message,
          details: {
            failures: error.failures,
            visibleSample: error.visibleSample ?? undefined,
          },
          visible_nodes: sample,
        },
        null,
        2,
      ),
      "utf8",
    );
    artifacts.push(path.basename(jsonFile));
  } catch {
    // best-effort diagnostics only
  }
  try {
    const png = screenshotPng(dev);
    const pngFile = path.join(caseDir, `failure-step-${stepIndex + 1}.png`);
    fs.writeFileSync(pngFile, png);
    artifacts.push(path.basename(pngFile));
  } catch {
    // best-effort diagnostics only
  }
  return artifacts;
}

async function runCase({ libraryCase, dev, runRoot, fixtures, args }) {
  const doc = libraryCase.doc;
  const caseDir = path.join(runRoot, doc.id);
  fs.mkdirSync(caseDir, { recursive: true });
  const result = {
    case: doc.id,
    title: doc.title,
    module: doc.module,
    type: doc.type,
    priority: doc.priority,
    device: doc.device,
    preconditions: doc.preconditions ?? [],
    status: "running",
    started_at: nowIso(),
    duration_ms: 0,
    fixture: null,
    steps: [],
    screenshots: [],
    failure: null,
    ui_review: doc.ui_review,
  };
  const started = Date.now();
  const shotCounters = new Map();
  const log = (...parts) => {
    if (args.verbose) console.log(...parts);
  };

  try {
    if (args.verbose) console.log(`\n=== ${doc.id} ${doc.title} ===`);
    if (doc.device === "real-device") {
      result.status = "skipped";
      result.skip_reason = "real-device";
      result.steps = [];
      result.finished_at = nowIso();
      fs.writeFileSync(path.join(caseDir, "result.json"), JSON.stringify(result, null, 2), "utf8");
      console.log(`SKIP ${doc.id} ${doc.title} (real-device)`);
      return result;
    }
    result.fixture = await fixtures.apply(doc.preconditions ?? [], doc.id, doc);
    if (args.verbose) {
      log(`[${doc.id}] fixture: ${JSON.stringify(result.fixture.applied)} (reset app data)`);
    }
    ensureIme(dev, { repoRoot: REPO_ROOT });

    for (let index = 0; index < doc.steps.length; index++) {
      const step = doc.steps[index];
      const stepStarted = Date.now();
      const actionKey = Object.keys(step).find(
        (key) => !["expect", "wait_ms", "shot"].includes(key),
      );
      const actionLabel = actionKey ?? (step.shot ? "shot" : "none");
      log(
        `[${doc.id}] step ${index + 1}/${doc.steps.length} ${actionLabel}`,
        JSON.stringify(step),
      );
      const stepResult = {
        index,
        action: actionLabel,
        status: "passed",
        duration_ms: 0,
        detail: null,
        shot: null,
        error: null,
      };
      try {
        const executed = await executeStep({
          dev,
          step,
          index,
          caseDir,
          shotCounters,
        });
        stepResult.action = executed.action;
        stepResult.detail = executed.detail;
        stepResult.shot = executed.shotFile;
        if (executed.shotFile) result.screenshots.push(executed.shotFile);
      } catch (error) {
        stepResult.status = "failed";
        stepResult.error = error.message;
        stepResult.duration_ms = Date.now() - stepStarted;
        result.steps.push(stepResult);
        result.status = "failed";
        result.failure = {
          stage: "step",
          step_index: index,
          action: actionLabel,
          message: error.message,
          details: {
            failures: error.failures,
            visibleSample: error.visibleSample,
          },
          artifacts: [],
        };
        result.failure.artifacts = await saveFailureArtifacts({
          dev,
          caseDir,
          stepIndex: index,
          error,
          result,
        });
        throw error;
      }
      stepResult.duration_ms = Date.now() - stepStarted;
      result.steps.push(stepResult);
    }
    result.status = "passed";
  } catch (error) {
    if (result.status !== "failed") {
      result.status = "failed";
      result.failure = {
        stage: result.fixture && !result.steps.length ? "fixture" : "setup",
        message: error.message,
        artifacts: [],
      };
    }
  } finally {
    try {
      await fixtures.cleanup();
    } catch {
      // cleanup is best-effort; individual hooks log their own errors
    }
    result.duration_ms = Date.now() - started;
    result.finished_at = nowIso();
    fs.writeFileSync(path.join(caseDir, "result.json"), JSON.stringify(result, null, 2), "utf8");
  }

  if (result.status === "passed") console.log(`PASS ${doc.id} ${doc.title} (${result.duration_ms}ms)`);
  else {
    console.log(
      `FAIL ${doc.id} ${doc.title} (${result.duration_ms}ms): ${result.failure?.message ?? "unknown"}`,
    );
    if (result.failure?.artifacts?.length) {
      console.log(`     artifacts: ${result.failure.artifacts.join(", ")}`);
    }
  }
  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const library = loadCaseLibrary(REPO_ROOT);
  if (library.errors.length) {
    console.error(`Case library validation failed (${library.errors.length}):`);
    for (const error of library.errors) console.error(` - ${error}`);
    process.exit(1);
  }
  const selection = selectCases(library, {
    modules: args.modules,
    priorities: args.priorities,
    types: args.types,
    ids: args.ids,
    tags: args.tags,
    device: args.device,
  });
  if (!selection.selected.length) {
    console.error("No cases matched the given filters.");
    process.exit(1);
  }
  if (args.list) {
    for (const item of selection.selected) {
      console.log(`${item.id}\t${item.doc.priority}\t${item.doc.device}\t${item.doc.module}`);
    }
    return;
  }
  const runId = args.runId ?? timestampRunId();
  const runRoot = path.join(REPO_ROOT, "docs", "qa", "runs", runId);
  const workDir = path.join(
    process.env.TEMP ?? process.env.TMPDIR ?? "/tmp",
    "finance-tracker-qa",
    runId,
  );
  fs.mkdirSync(runRoot, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });

  const dev = resolveDevice({ serial: args.serial, cwd: REPO_ROOT });
  const avdName = dev.avd;
  if (!avdName) {
    try {
      const res = dev.raw(["emu", "avd", "name"], { allowFailure: true });
      if (res.status === 0) dev.avd = res.stdout.trim();
    } catch {
      // non-fatal
    }
  }
  console.log(`device: ${dev.serial}${dev.avd ? ` (${dev.avd})` : ""}`);
  console.log(`run-id: ${runId} -> ${rel(REPO_ROOT, runRoot)}`);
  console.log(`cases: ${selection.selected.length}`);
  // Keep the debug bundle reachable over adb reverse; harmless on release builds.
  dev.raw(["reverse", "tcp:8081", "tcp:8081"], { allowFailure: true });
  const uiDaemon = await startUiDaemon(dev, { repoRoot: REPO_ROOT });
  if (uiDaemon.active) {
    console.log("ui-dump: persistent helper (uiautomator AccessibilityNodeInfoDumper)");
  } else {
    console.log(`ui-dump: stock uiautomator dump fallback (${uiDaemon.reason})`);
  }

  const fixtures = createFixtureManager({
    dev,
    repoRoot: REPO_ROOT,
    workDir,
    verbose: args.verbose,
    log: (...p) => console.log(...p),
  });

  const summary = {
    run_id: runId,
    started_at: nowIso(),
    finished_at: null,
    device: { serial: dev.serial, avd: dev.avd ?? null },
    filters: {
      modules: args.modules,
      priorities: args.priorities,
      types: args.types,
      ids: args.ids,
      tags: args.tags,
      device: args.device,
    },
    totals: { selected: selection.selected.length, passed: 0, failed: 0, skipped: 0 },
    skipped_real_device: library.cases
      .filter((c) => c.doc.device === "real-device" && !selection.selected.includes(c))
      .map((c) => ({ id: c.id, reason: "real-device" })),
    cases: [],
  };

  for (const item of selection.selected) {
    const result = await runCase({ libraryCase: item, dev, runRoot, fixtures, args });
    summary.cases.push({
      id: item.id,
      status: result.status,
      skip_reason: result.skip_reason ?? null,
      duration_ms: result.duration_ms,
      failure: result.failure,
    });
    if (result.status === "passed") summary.totals.passed++;
    else if (result.status === "skipped") {
      summary.totals.skipped++;
      summary.skipped_real_device.push({ id: item.id, reason: result.skip_reason ?? "skipped" });
    } else summary.totals.failed++;
    if (args.failFast && result.status === "failed") break;
  }
  await stopUiDaemon(dev);
  summary.finished_at = nowIso();
  summary.totals.not_run = summary.totals.selected - summary.cases.length;
  fs.writeFileSync(path.join(runRoot, "summary.json"), JSON.stringify(summary, null, 2), "utf8");
  console.log(
    `\nSummary: ${summary.totals.passed} passed, ${summary.totals.failed} failed, ${summary.totals.skipped} skipped, ${summary.totals.not_run} not run`,
  );
  console.log(`Evidence: ${rel(REPO_ROOT, runRoot)}`);
  process.exitCode = summary.totals.failed > 0 || summary.totals.not_run > 0 ? 1 : 0;
}

main().catch((error) => {
  console.error(error?.stack || String(error));
  process.exitCode = 1;
});
