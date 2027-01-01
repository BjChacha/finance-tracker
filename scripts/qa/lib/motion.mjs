// Deterministic motion verification from screenrecord frames (no LLM).
//
// The overlay scrim animation bug was invisible to static screenshots: a window-level
// translate moved the full-screen scrim together with the keypad panel, so the scrim
// appeared as a horizontal shadow edge sliding up from the bottom instead of fading in
// place. We sample the upper half of the screen (always above the keypad panel) and
// require at least one intermediate frame where the scrim darkens every scanned row by
// the same factor. A translating window splits rows between "baseline" and "fully
// shadowed" in the same frame, so its intermediate frames are not uniform and fail.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(path.resolve(process.cwd(), "package.json"));
const { PNG } = require("pngjs");

const BAND_START = 0.12;
const BAND_END = 0.48;
const UNIFORM_TOLERANCE = 0.06;
const MIN_UNIFORM_FRACTION = 0.9;
const MIN_SCRIM_DIFF = 0.12;
const MIN_INTERMEDIATE_RATIO = 0.04;
// A window-level translate splits rows into untouched and fully shadowed clusters, so
// the per-row ratios span almost the whole range (spread > 0.4). A true in-place scrim
// alpha fade multiplies every row by the same factor (spread < 0.12 in practice).
const MAX_RATIO_SPREAD = 0.12;

function runFfmpeg(args, cwd) {
  const res = spawnSync("ffmpeg", args, {
    cwd,
    encoding: "utf8",
    timeout: 60000,
    windowsHide: true,
  });
  if (res.error) throw new Error(`ffmpeg failed to spawn: ${res.error.message}`);
  if (res.status !== 0) {
    throw new Error(`ffmpeg exited ${res.status}: ${(res.stderr || "").slice(-400)}`);
  }
}

/** Extract all recorded frames scaled down for fast pixel analysis. */
export function extractFrames(mp4Path, outDir, width = 300) {
  fs.mkdirSync(outDir, { recursive: true });
  runFfmpeg(
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      mp4Path,
      "-vf",
      `scale=${width}:-2`,
      "-vsync",
      "0",
      path.join(outDir, "frame-%04d.png"),
    ],
    outDir,
  );
  return fs
    .readdirSync(outDir)
    .filter((name) => /^frame-\d{4}\.png$/.test(name))
    .sort()
    .map((name) => path.join(outDir, name));
}

function rowLuminance(png) {
  const bandTop = Math.floor(png.height * BAND_START);
  const bandBottom = Math.floor(png.height * BAND_END);
  const rows = [];
  for (let y = bandTop; y < bandBottom; y++) {
    let sum = 0;
    for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) * 4;
      sum += 0.2126 * png.data[i] + 0.7152 * png.data[i + 1] + 0.0722 * png.data[i + 2];
    }
    rows.push(sum / png.width);
  }
  return rows;
}

function mean(values) {
  return values.reduce((acc, value) => acc + value, 0) / values.length;
}

/**
 * Analyze frame luminance in the upper screen band. Returns a verdict and the metrics
 * used, so result.json records exactly why a motion assertion passed or failed.
 */
export function analyzeScrimFade(framePaths) {
  if (framePaths.length < 3) {
    return {
      ok: false,
      reason: `too few recorded frames (${framePaths.length}) for motion analysis`,
      metrics: { frames: framePaths.length },
    };
  }
  const rowsByFrame = framePaths.map((file) => rowLuminance(PNG.sync.read(fs.readFileSync(file))));
  const means = rowsByFrame.map(mean);
  const brightIndex = means.indexOf(Math.max(...means));
  const darkIndex = means.indexOf(Math.min(...means));
  const bright = rowsByFrame[brightIndex];
  const brightMean = means[brightIndex];
  const darkMean = means[darkIndex];
  const darkRatio = darkMean / brightMean;
  const scrimDelta = 1 - darkRatio;

  const base = { frames: framePaths.length, bright_frame: brightIndex, dark_frame: darkIndex, dark_ratio: Number(darkRatio.toFixed(4)) };

  if (scrimDelta < MIN_SCRIM_DIFF) {
    return {
      ok: false,
      reason: `scrim did not visibly dim the screen (dark/bright luminance ratio ${darkRatio.toFixed(3)})`,
      metrics: base,
    };
  }

  const intermediateFrames = [];
  let bestUniformity = 0;
  let bestSpread = Infinity;
  let bestFrame = null;
  let bestMeanRatio = null;
  rowsByFrame.forEach((rows, index) => {
    const usable = rows
      .map((value, row) => ({ value, base: bright[row] }))
      .filter((item) => item.base >= 8);
    if (usable.length < 10) return;
    const ratios = usable.map((item) => item.value / item.base);
    const ratioMean = mean(ratios);
    if (
      ratioMean <= darkRatio + MIN_INTERMEDIATE_RATIO ||
      ratioMean >= 1 - MIN_INTERMEDIATE_RATIO
    ) {
      return;
    }
    const ratioSpread = Math.max(...ratios) - Math.min(...ratios);
    const uniformRows = ratios.filter(
      (ratio) => Math.abs(ratio - ratioMean) <= UNIFORM_TOLERANCE,
    ).length;
    const uniformity = uniformRows / ratios.length;
    const frameMetrics = {
      frame: index,
      mean_ratio: Number(ratioMean.toFixed(4)),
      uniformity: Number(uniformity.toFixed(3)),
      spread: Number(ratioSpread.toFixed(3)),
    };
    intermediateFrames.push(frameMetrics);
    if (
      uniformity > bestUniformity ||
      (uniformity === bestUniformity && ratioSpread < bestSpread)
    ) {
      bestUniformity = uniformity;
      bestSpread = ratioSpread;
      bestFrame = index;
      bestMeanRatio = ratioMean;
    }
  });

  base.intermediate_frames = intermediateFrames;
  base.best_uniformity = Number(bestUniformity.toFixed(3));
  base.best_spread = bestFrame === null ? null : Number(bestSpread.toFixed(3));
  base.best_frame = bestFrame;
  base.best_mean_ratio = bestMeanRatio === null ? null : Number(bestMeanRatio.toFixed(4));

  if (!intermediateFrames.length) {
    return {
      ok: false,
      reason: "no intermediate scrim frames recorded between baseline and final dimming",
      metrics: base,
    };
  }
  if (bestUniformity < MIN_UNIFORM_FRACTION || bestSpread > MAX_RATIO_SPREAD) {
    return {
      ok: false,
      reason:
        `scrim darkened non-uniformly mid-animation (best uniform row fraction ${bestUniformity.toFixed(2)} < ${MIN_UNIFORM_FRACTION} or ` +
        `row ratio spread ${bestSpread.toFixed(2)} > ${MAX_RATIO_SPREAD}); ` +
        "a horizontal shadow edge sliding across the screen means the whole window translated",
      metrics: base,
    };
  }
  return { ok: true, reason: "scrim fades in place uniformly while only the panel translates", metrics: base };
}

/** Save the baseline, best intermediate and final frames as PNG evidence. */
export function saveMotionEvidence(framePaths, analysis, caseDir, baseName) {
  const artifacts = [];
  const metrics = analysis.metrics ?? {};
  const picks = [
    ["start", metrics.bright_frame ?? 0],
    ["mid", metrics.best_frame],
    ["end", metrics.dark_frame ?? framePaths.length - 1],
  ];
  const seen = new Set();
  for (const [label, index] of picks) {
    if (index === null || index === undefined || seen.has(index)) continue;
    seen.add(index);
    const src = framePaths[index];
    if (!src) continue;
    const filename = `${baseName}-frame-${label}.png`;
    fs.copyFileSync(src, path.join(caseDir, filename));
    artifacts.push(filename);
  }
  return artifacts;
}
