// Deterministic translation of YAML steps into adb/uiautomator operations.
import fs from "node:fs";
import path from "node:path";
import {
  APP_ID,
  DEEP_LINK_SCHEME,
  QA_IME_ID,
  QA_IME_RECEIVER,
  screenshotPng,
  sleep,
} from "./adb.mjs";
import {
  analyzeScrimFade,
  extractFrames,
  saveMotionEvidence,
} from "./motion.mjs";
import {
  centerOf,
  describeCandidate,
  dumpUi,
  findNodes,
  isSelectorAbsent,
  nodeMatches,
  normalizeText,
  parseUiXml,
  screenCenter,
  selectorLabel,
  waitForTree,
} from "./ui.mjs";

export class StepError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "StepError";
    Object.assign(this, details);
  }
}

const META_KEYS = new Set(["expect", "wait_ms", "shot"]);
const ACTION_KEYS = [
  "launch",
  "tap",
  "long_press",
  "input",
  "clear_text",
  "back",
  "swipe",
  "scroll_to",
  "wait_for",
  "assert_visible",
  "assert_absent",
  "assert_text",
  "sleep",
  "shot",
  "shell",
  "capture_motion",
];

function getAction(step) {
  const keys = ACTION_KEYS.filter((key) => key in step && !(key === "shot" && META_KEYS.has("shot")))
    .filter((key) => key !== "shot" || Object.keys(step).filter((k) => !META_KEYS.has(k) && k !== "shot").length === 0);
  if (keys.length > 1) {
    throw new StepError(`step has multiple action keys: ${keys.join(", ")}`);
  }
  if (!keys.length) return { action: "none", payload: null };
  return { action: keys[0], payload: step[keys[0]] };
}

function stripMetaKeys(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj ?? {})) {
    if (k === "timeout_ms" || k === "duration_ms" || k === "absent") continue;
    out[k] = v;
  }
  return out;
}

function selectorFromWait(payload) {
  return stripMetaKeys(payload);
}

function diagnosticSample(tree, limit = 30) {
  if (!tree) return [];
  const seen = new Set();
  const out = [];
  for (const node of tree.nodes) {
    if (!node.visible) continue;
    const label = node.text || node.desc || (node.id ? `id:${node.id}` : "");
    if (!label || seen.has(label)) continue;
    seen.add(label);
    out.push(label);
    if (out.length >= limit) break;
  }
  return out;
}

function formatNotFound(selector, tree) {
  const sample = diagnosticSample(tree);
  return `selector ${selectorLabel(selector)} not found; visible sample: ${JSON.stringify(sample)}`;
}

function findSingleTarget(tree, selector) {
  if (selector && typeof selector === "object" && selector.point) {
    return { x: selector.point[0], y: selector.point[1], node: null };
  }
  const matches = findNodes(tree, selector);
  if (!matches.length) {
    throw new StepError(formatNotFound(selector, tree), { selector });
  }
  const node = matches[0];
  if (!node.bounds) throw new StepError(`selector ${selectorLabel(selector)} matched a node without bounds`);
  return { x: node.bounds.cx, y: node.bounds.cy, node, matchCount: matches.length };
}

function checkItem(tree, item) {
  if (item && typeof item === "object" && item.point) {
    const inScreen =
      item.point[0] >= tree.screen.x1 &&
      item.point[0] < tree.screen.x2 &&
      item.point[1] >= tree.screen.y1 &&
      item.point[1] < tree.screen.y2;
    return { ok: inScreen, selector: item };
  }
  if (isSelectorAbsent(item)) {
    const found = findNodes(tree, stripMetaKeys(item));
    return { ok: found.length === 0, selector: item, actual: found.length };
  }
  const found = findNodes(tree, item);
  return { ok: found.length > 0, selector: item, actual: found.length };
}

/**
 * Evaluate `expect` against a UI tree. Returns {ok, failures[]} where each failure carries a
 * human-readable summary for result.json.
 */
export function evaluateExpect(tree, expect, context = {}) {
  if (!expect) return { ok: true, failures: [] };
  const failures = [];
  for (const item of expect.visible ?? []) {
    const result = checkItem(tree, item);
    if (!result.ok) {
      failures.push({
        kind: "visible",
        selector: selectorLabel(item),
        message: `expected visible ${selectorLabel(item)}`,
      });
    }
  }
  for (const item of expect.absent ?? []) {
    const result = checkItem(tree, item);
    if (result.ok) {
      failures.push({
        kind: "absent",
        selector: selectorLabel(item),
        message: `expected absent ${selectorLabel(item)}`,
      });
    }
  }
  if (expect.equals !== undefined || expect.contains !== undefined) {
    const target = context.compareTarget;
    if (!target) {
      failures.push({
        kind: "text",
        selector: null,
        message: "expect.equals/contains requires a target selector",
      });
    } else {
      const matches = findNodes(tree, target);
      if (!matches.length) {
        failures.push({
          kind: "text",
          selector: selectorLabel(target),
          message: `target ${selectorLabel(target)} for text comparison not found`,
        });
      } else {
        const actual = matches[0].text || matches[0].desc;
        if (expect.equals !== undefined && actual !== normalizeText(expect.equals)) {
          failures.push({
            kind: "text.equals",
            selector: selectorLabel(target),
            message: `expected text equals ${JSON.stringify(expect.equals)} but got ${JSON.stringify(actual)}`,
          });
        }
        if (expect.contains !== undefined && !actual.includes(normalizeText(expect.contains))) {
          failures.push({
            kind: "text.contains",
            selector: selectorLabel(target),
            message: `expected text containing ${JSON.stringify(expect.contains)} but got ${JSON.stringify(actual)}`,
          });
        }
      }
    }
  }
  return { ok: failures.length === 0, failures };
}

async function waitForExpect(dev, expect, { timeoutMs, context }) {
  const deadlineTimeout = timeoutMs ?? 5000;
  let lastFailures = [];
  const result = await waitForTree(
    dev,
    (tree) => {
      const verdict = evaluateExpect(tree, expect, context);
      lastFailures = verdict.failures;
      return verdict;
    },
    { timeoutMs: deadlineTimeout, intervalMs: 90 },
  );
  if (!result.ok) {
    const reasons = lastFailures.map((failure) => failure.message).join("; ") || result.detail;
    throw new StepError(`expect failed after ${deadlineTimeout}ms: ${reasons}`, {
      failures: lastFailures,
      visibleSample: diagnosticSample(result.tree),
    });
  }
  return result.tree;
}

function waitPayloadToExpect(payload, invert = false) {
  const selector = selectorFromWait(payload);
  const visible = [selector];
  return invert ? { absent: visible } : { visible };
}

function actionExpectForStep(action, payload, step) {
  if (step.expect) return step.expect;
  if (action === "assert_visible") {
    if (Array.isArray(payload?.visible)) return { visible: payload.visible };
    return { visible: [selectorFromWait(payload)] };
  }
  if (action === "assert_absent") {
    if (Array.isArray(payload?.visible)) return { absent: payload.visible };
    if (Array.isArray(payload?.absent)) return { absent: payload.absent };
    return { absent: [selectorFromWait(payload)] };
  }
  return null;
}

function compareTargetForStep(action, payload, step) {
  if (action === "tap" || action === "long_press") return payload;
  if (action === "assert_text") return payload.target;
  if (action === "wait_for") return selectorFromWait(payload);
  if (action === "assert_visible" && !Array.isArray(payload?.visible)) return selectorFromWait(payload);
  return undefined;
}

function baseBroadcast(dev, args) {
  const res = dev.shell(
    ["am", "broadcast", "-n", QA_IME_RECEIVER, "-a", "com.qa.adbime.INPUT", ...args],
    { timeout: 8000, allowFailure: true },
  );
  if (res.status !== 0) {
    throw new StepError(`IME broadcast failed: ${String(res.stderr || res.stdout).trim()}`);
  }
}

function imeText(dev, op, text = "", count = 1) {
  const args = ["--es", "op", op];
  if (op === "text") {
    args.push("--es", "msg", Buffer.from(text, "utf8").toString("base64"));
  } else if (op === "del") {
    args.push("--ei", "count", String(count));
  }
  baseBroadcast(dev, args);
}

async function focusInput(dev, selector) {
  const tree = await dumpUi(dev);
  let target;
  if (selector) {
    target = findSingleTarget(tree, selector).node;
  } else {
    const editables = tree.nodes.filter(
      (n) => n.visible && /EditText|TextInput/i.test(n.className || ""),
    );
    if (!editables.length) {
      throw new StepError(`no visible EditText to focus; visible sample: ${JSON.stringify(diagnosticSample(tree))}`);
    }
    target = editables.find((n) => n.focused) ?? editables[0];
  }
  if (!target.bounds) throw new StepError("input target has no bounds");
  dev.shell(["input", "tap", String(target.bounds.cx), String(target.bounds.cy)]);
  await sleep(260);
  return tree;
}

async function imeTopEdge(dev) {
  try {
    const res = dev.shell(["dumpsys", "window"], { timeout: 8000, allowFailure: true });
    const out = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
    // Example: InsetsSource id=3 type=ime frame=[0,1848][1200,2608] visible=true
    const match = /InsetsSource\b[^\n]*\btype=ime\b[^\n]*\bframe=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\][^\n]*\bvisible=true\b/.exec(out);
    if (match) return Number(match[2]);
  } catch {
    // best-effort; if dumpsys fails we keep the normal tap path
  }
  return null;
}

/**
 * A visible software keyboard swallows taps below its top edge even though uiautomator still
 * reports the app's occluded controls as visible. Dismiss the IME first (like a real user
 * pressing Back) and re-resolve the selector against the resized layout.
 */
async function resolveTapTarget(dev, selector) {
  let tree = await dumpUi(dev);
  let target = findSingleTarget(tree, selector);
  let dismissedIme = false;
  if (target.node && target.y > tree.screen.y2 - 1000) {
    const imeTop = await imeTopEdge(dev);
    if (imeTop !== null && target.y >= imeTop) {
      dev.shell(["input", "keyevent", "4"], { allowFailure: true });
      await sleep(380);
      dismissedIme = true;
      tree = await dumpUi(dev);
      target = findSingleTarget(tree, selector);
    }
  }
  return { ...target, dismissedIme };
}

function whitelistedShell(dev, cmd) {
  const text = String(cmd ?? "").trim();
  const match = /^adb shell (.+)$/.exec(text);
  if (!match) throw new StepError(`shell step must start with "adb shell": ${text}`);
  const remote = match[1].trim();
  if (!/^am start\b/.test(remote)) {
    throw new StepError(`shell step only whitelists "am start": ${text}`);
  }
  if (/[;|`$()\n\r]/.test(remote) || /&&/.test(remote)) {
    throw new StepError(`shell step contains disallowed shell metacharacters: ${text}`);
  }
  const res = dev.shellCommand(remote, { timeout: 15000, allowFailure: true });
  if (res.status !== 0) {
    throw new StepError(`shell step failed (${res.status}): ${String(res.stderr || res.stdout).trim()}`);
  }
  return res.stdout;
}

/** Motion trigger is still a normal deterministic user input, only whitelisted commands. */
function runMotionTrigger(dev, trigger) {
  const text = String(trigger ?? "").trim();
  const match = /^adb shell (.+)$/.exec(text);
  if (!match) {
    throw new StepError(`capture_motion trigger must start with "adb shell": ${text}`);
  }
  const remote = match[1].trim();
  const allowed =
    /^am start\b/.test(remote) ||
    /^input keyevent 4$/.test(remote) ||
    /^input tap \d+ \d+$/.test(remote);
  if (!allowed) {
    throw new StepError(
      `capture_motion trigger only whitelists "am start ...", "input keyevent 4" or "input tap <x> <y>": ${text}`,
    );
  }
  if (/[;|`$()\n\r]/.test(remote) || /&&/.test(remote)) {
    throw new StepError(`capture_motion trigger contains disallowed shell metacharacters: ${text}`);
  }
  const res = dev.shellCommand(remote, { timeout: 15000, allowFailure: true });
  if (res.status !== 0) {
    throw new StepError(`motion trigger failed (${res.status}): ${String(res.stderr || res.stdout).trim()}`);
  }
}

async function captureMotion({ dev, payload, caseDir }) {
  const name = sanitizeShotName(payload.name);
  if (!name) throw new StepError(`invalid capture_motion name: ${JSON.stringify(payload.name)}`);
  const check = payload.check ?? "scrim-fade-in-place";
  if (check !== "scrim-fade-in-place") {
    throw new StepError(`unsupported capture_motion check: ${check}`);
  }
  const durationMs = Number.isInteger(payload.duration_ms) ? payload.duration_ms : 2000;
  const delayMs = Number.isInteger(payload.delay_ms) ? payload.delay_ms : 450;
  const limitSec = Math.max(1, Math.ceil(durationMs / 1000));
  const remote = `/data/local/tmp/qa-motion-${Date.now()}.mp4`;
  const localVideo = path.join(caseDir, `${name}.mp4`);
  const framesDir = path.join(caseDir, `.${name}-frames`);
  const artifacts = [];

  dev.shell(["rm", "-f", remote], { allowFailure: true });
  const recorder = dev.spawn([
    "shell",
    "screenrecord",
    "--bit-rate",
    "16000000",
    "--time-limit",
    String(limitSec),
    remote,
  ]);
  let recorderError = "";
  recorder.stderr.on("data", (chunk) => {
    recorderError += chunk.toString();
  });
  const closed = new Promise((resolve) => {
    recorder.on("close", (code) => resolve(code));
    recorder.on("error", (error) => {
      recorderError += error.message;
      resolve(-1);
    });
  });

  await sleep(delayMs);
  try {
    runMotionTrigger(dev, payload.trigger);
  } catch (error) {
    recorder.kill();
    await Promise.race([closed, sleep(1000)]);
    throw error;
  }
  await Promise.race([
    closed,
    sleep(limitSec * 1000 + 4000).then(() => {
      recorder.kill();
      return null;
    }),
  ]);
  await sleep(180);

  try {
    dev.pull(remote, localVideo);
  } catch (error) {
    throw new StepError(`capture_motion could not pull recording: ${error.message} (${recorderError.trim()})`);
  }
  dev.shell(["rm", "-f", remote], { allowFailure: true });
  artifacts.push(`${name}.mp4`);

  let frames;
  try {
    fs.rmSync(framesDir, { recursive: true, force: true });
    frames = extractFrames(localVideo, framesDir);
    const analysis = analyzeScrimFade(frames);
    const saved = saveMotionEvidence(frames, analysis, caseDir, name);
    artifacts.push(...saved);
    const analysisFile = `${name}-analysis.json`;
    fs.writeFileSync(
      path.join(caseDir, analysisFile),
      JSON.stringify(
        {
          name,
          check,
          trigger: payload.trigger,
          duration_ms: durationMs,
          verdict: analysis,
          artifacts,
        },
        null,
        2,
      ),
      "utf8",
    );
    artifacts.push(analysisFile);
    if (!analysis.ok) {
      throw new StepError(`capture_motion ${check} failed: ${analysis.reason}`, {
        motion: analysis.metrics,
      });
    }
    return {
      check,
      trigger: payload.trigger,
      duration_ms: durationMs,
      video: `${name}.mp4`,
      artifacts: artifacts.filter((item) => item.includes("-frame-") || item.endsWith("-analysis.json")),
      analysis: analysis.metrics,
    };
  } finally {
    fs.rmSync(framesDir, { recursive: true, force: true });
  }
}

export function sanitizeShotName(name) {
  return String(name)
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function saveShot(dev, caseDir, shotName, counters) {
  const base = sanitizeShotName(shotName);
  if (!base) throw new StepError(`invalid shot name: ${JSON.stringify(shotName)}`);
  let filename = `${base}.png`;
  if (fs.existsSync(path.join(caseDir, filename))) {
    const n = (counters.get(base) ?? 1) + 1;
    counters.set(base, n);
    filename = `${base}-${n}.png`;
  } else {
    counters.set(base, 1);
  }
  const file = path.join(caseDir, filename);
  const png = screenshotPng(dev);
  fs.writeFileSync(file, png);
  return filename;
}

function scrollSelectorFromPayload(payload) {
  const selector = {};
  for (const key of ["text", "text_contains", "desc", "id", "index"]) {
    if (payload && payload[key] !== undefined) selector[key] = payload[key];
  }
  if (!Object.keys(selector).length) {
    throw new StepError(`scroll_to requires a selector (text/text_contains/desc/id): ${JSON.stringify(payload)}`);
  }
  return selector;
}

/**
 * Scroll the current scroll container until the target node sits fully inside the safe viewport
 * (below the fixed header and above the floating tab bar / gesture area). Fixed-count swipes
 * drift with inertia, so this closes the loop using the target's live bounds instead.
 */
async function scrollTo({ dev, payload }) {
  const selector = scrollSelectorFromPayload(payload ?? {});
  const preferredDirection = payload?.direction === "down" ? "down" : "up";
  const maxSwipes = Number.isInteger(payload?.max_swipes)
    ? Math.max(1, Math.min(30, payload.max_swipes))
    : 12;
  const swipeDuration = Number.isInteger(payload?.duration_ms)
    ? Math.max(100, payload.duration_ms)
    : 550;
  const settleMs = Number.isInteger(payload?.settle_ms)
    ? Math.max(0, payload.settle_ms)
    : 420;
  let lastTree = null;
  let attempts = 0;
  let lastLocation = null;
  let previousMatch = null;
  const sameBounds = (a, b) =>
    !!a &&
    !!b &&
    Math.abs(a.x1 - b.x1) <= 4 &&
    Math.abs(a.y1 - b.y1) <= 4 &&
    Math.abs(a.x2 - b.x2) <= 4 &&
    Math.abs(a.y2 - b.y2) <= 4;

  for (let attempt = 0; attempt <= maxSwipes; attempt++) {
    const tree = await dumpUi(dev);
    lastTree = tree;
    const screen = screenCenter(tree);
    const marginTop = Number.isInteger(payload?.margin_top)
      ? payload.margin_top
      : Math.round(screen.height * 0.08);
    const marginBottom = Number.isInteger(payload?.margin_bottom)
      ? payload.margin_bottom
      : Math.round(screen.height * 0.125);
    const safeTop = tree.screen.y1 + marginTop;
    const safeBottom = tree.screen.y2 - marginBottom;

    const visibleMatches = findNodes(tree, selector);
    const matches = visibleMatches.length
      ? visibleMatches
      : findNodes(tree, selector, { visibleOnly: false });
    const safeNode = matches.find(
      (node) =>
        node.bounds &&
        node.bounds.y1 >= safeTop &&
        node.bounds.y2 <= safeBottom,
    );
    if (safeNode) {
      return {
        selector: selectorLabel(selector),
        attempts,
        bounds: [safeNode.bounds.x1, safeNode.bounds.y1, safeNode.bounds.x2, safeNode.bounds.y2],
        safe_top: safeTop,
        safe_bottom: safeBottom,
      };
    }
    // Content end: the last swipe could not move the node further, but the node is visible
    // and its centre is comfortably tappable (some footers sit just under the safe margin).
    if (
      attempt > 0 &&
      matches.length &&
      matches[0].bounds &&
      sameBounds(matches[0].bounds, previousMatch) &&
      matches[0].visible &&
      matches[0].bounds.y1 >= tree.screen.y1 + 20 &&
      (matches[0].bounds.y1 + matches[0].bounds.y2) / 2 <= tree.screen.y2 - 120
    ) {
      return {
        selector: selectorLabel(selector),
        attempts,
        bounds: [
          matches[0].bounds.x1,
          matches[0].bounds.y1,
          matches[0].bounds.x2,
          matches[0].bounds.y2,
        ],
        safe_top: safeTop,
        safe_bottom: safeBottom,
        settled_at_scroll_end: true,
      };
    }
    if (attempt === maxSwipes) break;

    const defaultDistance = Number.isInteger(payload?.distance)
      ? Math.max(1, Math.min(payload.distance, screen.height - 200))
      : Math.round(screen.height * 0.4);
    let direction = preferredDirection;
    let distance = defaultDistance;
    if (matches.length && matches[0].bounds) {
      const b = matches[0].bounds;
      lastLocation = [b.x1, b.y1, b.x2, b.y2];
      if (b.y2 > safeBottom) {
        direction = "up";
        distance = Math.min(defaultDistance, Math.max(120, b.y2 - safeBottom + 40));
      } else if (b.y1 < safeTop) {
        direction = "down";
        distance = Math.min(defaultDistance, Math.max(120, safeTop - b.y1 + 40));
      }
    }

    const cx = tree.screen.x1 + Math.round(screen.width * 0.93);
    let y1;
    let y2;
    if (direction === "up") {
      y1 = Math.round(tree.screen.y1 + screen.height * 0.72);
      y2 = Math.max(tree.screen.y1 + 120, y1 - distance);
    } else {
      y1 = Math.round(tree.screen.y1 + screen.height * 0.34);
      y2 = Math.min(tree.screen.y2 - 140, y1 + distance);
    }
    const res = dev.shell(["input", "swipe", String(cx), String(y1), String(cx), String(y2), String(swipeDuration)]);
    if (res.status !== 0) throw new StepError("scroll_to swipe failed");
    previousMatch = matches.length && matches[0].bounds ? { ...matches[0].bounds } : null;
    attempts += 1;
    await sleep(settleMs);
  }

  throw new StepError(
    `scroll_to ${selectorLabel(selector)} failed after ${maxSwipes} swipes; last bounds ${JSON.stringify(lastLocation)}`,
    { visibleSample: diagnosticSample(lastTree) },
  );
}

/**
 * Execute one YAML step. Returns { action, detail, shotFile, tree }.
 */
export async function executeStep({
  dev,
  step,
  index,
  caseDir,
  shotCounters,
  screenshotDelayMs = 90,
}) {
  const { action, payload } = getAction(step);
  const stepWaitMs = Number.isInteger(step.wait_ms) ? step.wait_ms : undefined;
  const expect = actionExpectForStep(action, payload, step);
  const compareTarget = compareTargetForStep(action, payload, step);
  let detail = null;

  switch (action) {
    case "launch": {
      const route = payload.route ?? "/";
      const url = `${DEEP_LINK_SCHEME}://${route}`;
      // adb shell parses an unquoted `&` as a command separator; wrap the URL in single quotes
      // so query parameters (period/key, title/type, ...) reach the app intact.
      const urlArg = `'${url.replace(/'/g, `'\\''`)}'`;
      if (payload.cold) {
        dev.shell(["am", "force-stop", APP_ID]);
        await sleep(250);
      }
      const res = dev.shell(
        ["am", "start", "-W", "-a", "android.intent.action.VIEW", "-d", urlArg],
        { timeout: 25000, allowFailure: true },
      );
      if (res.status !== 0) {
        throw new StepError(`launch failed for ${url}: ${String(res.stderr || res.stdout).trim()}`);
      }
      detail = { route, url, cold: Boolean(payload.cold) };
      break;
    }
    case "tap": {
      const { x, y, matchCount, dismissedIme } = await resolveTapTarget(dev, payload);
      const res = dev.shell(["input", "tap", String(x), String(y)]);
      if (res.status !== 0) throw new StepError(`tap failed at ${x},${y}`);
      detail = { x, y, matchCount: matchCount ?? 1, dismissed_ime: dismissedIme };
      break;
    }
    case "long_press": {
      const duration = Number.isInteger(payload.duration_ms) ? payload.duration_ms : 800;
      const selector = stripMetaKeys(payload);
      const { x, y } = await resolveTapTarget(dev, selector);
      const res = dev.shell(["input", "swipe", String(x), String(y), String(x), String(y), String(duration)]);
      if (res.status !== 0) throw new StepError(`long_press failed at ${x},${y}`);
      detail = { x, y, duration_ms: duration };
      break;
    }
    case "input": {
      await focusInput(dev, payload.target);
      imeText(dev, "clear");
      await sleep(110);
      imeText(dev, "text", String(payload.text ?? ""));
      await sleep(180);
      detail = { text: payload.text };
      break;
    }
    case "clear_text": {
      await focusInput(dev, payload && Object.keys(payload).length ? stripMetaKeys(payload) : null);
      imeText(dev, "clear");
      await sleep(130);
      detail = { cleared: true };
      break;
    }
    case "back": {
      const res = dev.shell(["input", "keyevent", "4"]);
      if (res.status !== 0) throw new StepError("back key event failed");
      await sleep(140);
      detail = { keyevent: 4 };
      break;
    }
    case "swipe": {
      // A visible IME consumes gestures that start inside its frame and shrinks the form viewport.
      // Dismiss it first (real user behaviour) so the swipe scrolls the app content.
      const imeTopBeforeSwipe = await imeTopEdge(dev);
      if (imeTopBeforeSwipe !== null) {
        dev.shell(["input", "keyevent", "4"], { allowFailure: true });
        await sleep(380);
      }
      const tree = await dumpUi(dev);
      const screen = screenCenter(tree);
      let x1, y1, x2, y2;
      if (payload.target) {
        const { node } = findSingleTarget(tree, payload.target);
        const b = node?.bounds;
        if (!b) throw new StepError("swipe target has no bounds");
        if (payload.direction === "up" || payload.direction === "down") {
          const up = payload.direction === "up";
          let fromY = up ? b.y1 + b.height * 0.78 : b.y1 + b.height * 0.22;
          let toY = up ? b.y1 + b.height * 0.22 : b.y1 + b.height * 0.78;
          if (Number.isInteger(payload.distance)) {
            const dist = Math.max(1, payload.distance);
            fromY = b.cy;
            toY = up
              ? Math.max(tree.screen.y1 + 20, fromY - dist)
              : Math.min(tree.screen.y2 - 20, fromY + dist);
          }
          x1 = x2 = b.cx;
          y1 = Math.round(fromY);
          y2 = Math.round(toY);
        } else {
          const left = payload.direction === "left";
          let fromX = left ? b.x1 + b.width * 0.78 : b.x1 + b.width * 0.22;
          let toX = left ? b.x1 + b.width * 0.22 : b.x1 + b.width * 0.78;
          if (Number.isInteger(payload.distance)) {
            const dist = Math.max(1, payload.distance);
            fromX = b.cx;
            toX = left
              ? Math.max(tree.screen.x1 + 20, fromX - dist)
              : Math.min(tree.screen.x2 - 20, fromX + dist);
          }
          y1 = y2 = b.cy;
          x1 = Math.round(fromX);
          x2 = Math.round(toX);
        }
      } else {
        const cyTop = tree.screen.y1 + screen.height * 0.34;
        const cyBottom = tree.screen.y1 + screen.height * 0.72;
        const cxLeft = tree.screen.x1 + screen.width * 0.22;
        const cxRight = tree.screen.x1 + screen.width * 0.78;
        const verticalDistance = Number.isInteger(payload.distance)
          ? Math.max(1, Math.min(payload.distance, screen.height - 200))
          : Math.round(screen.height * 0.38);
        const horizontalDistance = Number.isInteger(payload.distance)
          ? Math.max(1, Math.min(payload.distance, screen.width - 200))
          : Math.round(screen.width * 0.56);
        if (payload.direction === "up") {
          x1 = x2 = tree.screen.x1 + screen.width - 85;
          y1 = Math.round(cyBottom);
          y2 = Math.round(cyBottom - verticalDistance);
        } else if (payload.direction === "down") {
          x1 = x2 = tree.screen.x1 + screen.width - 85;
          y1 = Math.round(cyTop);
          y2 = Math.round(cyTop + verticalDistance);
        } else if (payload.direction === "left") {
          y1 = y2 = screen.y;
          x1 = Math.round(cxRight);
          x2 = Math.round(cxRight - horizontalDistance);
        } else {
          y1 = y2 = screen.y;
          x1 = Math.round(cxLeft);
          x2 = Math.round(cxLeft + horizontalDistance);
        }
      }
      const duration = Number.isInteger(payload.duration_ms) ? payload.duration_ms : 500;
      const res = dev.shell(["input", "swipe", String(x1), String(y1), String(x2), String(y2), String(duration)]);
      if (res.status !== 0) throw new StepError("swipe failed");
      // Let scroll momentum/inertia settle before the next dump or consecutive swipe.
      await sleep(260);
      detail = { direction: payload.direction, from: [x1, y1], to: [x2, y2], duration_ms: duration };
      break;
    }
    case "scroll_to": {
      detail = await scrollTo({ dev, payload });
      break;
    }
    case "wait_for": {
      const timeoutMs = Number.isInteger(payload.timeout_ms) ? payload.timeout_ms : 30000;
      const selector = selectorFromWait(payload);
      const absent = payload.absent === true;
      const result = await waitForTree(
        dev,
        (tree) => {
          const found = findNodes(tree, selector);
          return absent ? found.length === 0 : found.length > 0;
        },
        { timeoutMs, intervalMs: 90 },
      );
      if (!result.ok) {
        const reason = result.error?.message ?? `condition not met within ${timeoutMs}ms`;
        throw new StepError(`wait_for ${selectorLabel(selector)} failed: ${reason}`, {
          visibleSample: diagnosticSample(result.tree),
        });
      }
      detail = { selector: selectorLabel(selector), timeout_ms: timeoutMs, absent };
      break;
    }
    case "assert_visible":
    case "assert_absent": {
      const timeoutMs = stepWaitMs ?? 2500;
      await waitForExpect(dev, expect, { timeoutMs, context: { compareTarget } });
      detail = { assertions: expect };
      break;
    }
    case "assert_text": {
      const timeoutMs = stepWaitMs ?? 2500;
      const target = payload.target;
      const comparison = { equals: payload.equals, contains: payload.contains };
      const result = await waitForTree(
        dev,
        (tree) => {
          if (!target) return { ok: false, failures: [{ message: "missing target" }] };
          const matches = findNodes(tree, target);
          if (!matches.length) {
            return { ok: false, failures: [{ message: `target not found: ${selectorLabel(target)}` }] };
          }
          const actual = matches[0].text || matches[0].desc;
          const failures = [];
          if (comparison.equals !== undefined && actual !== normalizeText(comparison.equals)) {
            failures.push({ message: `equals ${JSON.stringify(comparison.equals)} got ${JSON.stringify(actual)}` });
          }
          if (comparison.contains !== undefined && !actual.includes(normalizeText(comparison.contains))) {
            failures.push({ message: `contains ${JSON.stringify(comparison.contains)} got ${JSON.stringify(actual)}` });
          }
          return { ok: failures.length === 0, failures };
        },
        { timeoutMs, intervalMs: 90 },
      );
      if (!result.ok) {
        throw new StepError(`assert_text failed: ${result.detail?.message ?? "condition not met"}`);
      }
      detail = { target: selectorLabel(target), ...comparison };
      break;
    }
    case "sleep": {
      await sleep(Number(payload.ms) || 0);
      detail = { ms: payload.ms };
      break;
    }
    case "shell": {
      const stdout = whitelistedShell(dev, payload);
      await sleep(160);
      detail = { cmd: payload, stdout: stdout.trim() };
      break;
    }
    case "capture_motion": {
      detail = await captureMotion({ dev, payload, caseDir });
      break;
    }
    case "shot":
    case "none":
      break;
    default:
      throw new StepError(`unsupported action: ${action}`);
  }

  let finalTree = null;
  if (expect && action !== "assert_visible" && action !== "assert_absent") {
    const timeoutMs = stepWaitMs ?? 5000;
    finalTree = await waitForExpect(dev, expect, { timeoutMs, context: { compareTarget } });
  } else if (expect && (action === "assert_visible" || action === "assert_absent")) {
    finalTree = await waitForTree(
      dev,
      (tree) => evaluateExpect(tree, expect, { compareTarget }),
      { timeoutMs: stepWaitMs ?? 2500, intervalMs: 90 },
    ).then((r) => r.tree);
  } else if (action !== "none" && action !== "shot") {
    // Actions already wait for input/uiautomator command completion; the next wait_for or
    // expect polls the tree quickly, so a blanket post-step sleep only adds latency.
    await sleep(20);
  }

  let shotFile = null;
  if (step.shot) {
    if (action !== "none" && action !== "shot") await sleep(screenshotDelayMs);
    shotFile = saveShot(dev, caseDir, step.shot, shotCounters);
  }

  return { action, detail, shotFile, tree: finalTree };
}

export function parseFailureTree(xml) {
  return parseUiXml(xml);
}

export function visibleCandidates(tree, limit = 80) {
  return tree.nodes
    .filter((n) => n.visible && (n.text || n.desc || n.clickable))
    .slice()
    .map(describeCandidate)
    .slice(0, limit);
}
