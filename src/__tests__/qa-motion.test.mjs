import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PNG } from "pngjs";
import { analyzeScrimFade } from "../../scripts/qa/lib/motion.mjs";

function writeFrame(file, brightnessForRow) {
  const width = 120;
  const height = 400;
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    const value = Math.round(brightnessForRow(y, height));
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      png.data[i] = value;
      png.data[i + 1] = value;
      png.data[i + 2] = value;
      png.data[i + 3] = 255;
    }
  }
  fs.writeFileSync(file, PNG.sync.write(png));
}

describe("analyzeScrimFade", () => {
  let dir;
  let index = 0;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "qa-motion-test-"));
    index = 0;
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function frames(rows) {
    return rows.map((row) => {
      const file = path.join(dir, `frame-${String(++index).padStart(4, "0")}.png`);
      writeFrame(file, row);
      return file;
    });
  }

  it("accepts an in-place uniform scrim fade", () => {
    const verdict = analyzeScrimFade(
      frames([() => 120, () => 80, () => 55]),
    );
    expect(verdict.ok).toBe(true);
    expect(verdict.metrics.best_spread).toBeLessThanOrEqual(0.12);
    expect(verdict.metrics.best_uniformity).toBe(1);
  });

  it("rejects a translating window whose intermediate frame has a horizontal edge", () => {
    const verdict = analyzeScrimFade(
      frames([
        () => 120,
        (y, height) => (y < height * 0.3 ? 120 : 55),
        () => 55,
      ]),
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/non-uniformly/);
    expect(verdict.metrics.best_spread).toBeGreaterThan(0.12);
  });

  it("reports when the recording skipped all intermediate scrim frames", () => {
    const verdict = analyzeScrimFade(
      frames([() => 120, () => 55, () => 55]),
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/no intermediate scrim frames/);
  });
});
