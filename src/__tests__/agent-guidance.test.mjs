import path from "node:path";
import { createRepoView } from "../../scripts/agent-guidance/repo-view.mjs";
import { POLICIES, runChecks } from "../../scripts/agent-guidance/rules.mjs";
import { runAblation } from "../../scripts/agent-guidance/ablation.mjs";

const root = path.resolve(process.cwd());
let cachedAblation;

function ablation() {
  cachedAblation ??= runAblation(root);
  return cachedAblation;
}

describe("agent guidance gate", () => {
  it("passes on the baseline repository and discovers tool/docs artifacts", () => {
    const result = runChecks(createRepoView(root));
    expect(result.violations).toEqual([]);
    expect(result.entries.length).toBeGreaterThan(100);
    const categories = new Set(result.entries.map((entry) => entry.category));
    for (const category of ["root-instructions", "claude", "codex", "opencode", "pi", "cursor", "trellis", "docs"]) {
      expect(categories.has(category)).toBe(true);
    }
  });

  it("covers every policy with an ablation scenario", () => {
    const covered = new Set(ablation().scenarios.map((scenario) => scenario.policy));
    for (const policy of POLICIES) {
      expect(covered.has(policy.id)).toBe(true);
    }
  });

  it("detects every policy mutation", () => {
    const report = ablation();
    expect(report.summary.mutationScenarios).toBeGreaterThanOrEqual(POLICIES.length);
    expect(report.summary.allMutationsDetected).toBe(true);
    expect(report.summary.detectionRate).toBe(1);
  });

  it("keeps passing when prose is stripped but executable pointers remain", () => {
    const report = ablation();
    expect(report.controls.filter((item) => item.kind === "passes-without-prose").length).toBeGreaterThanOrEqual(2);
    expect(report.summary.proseControlsPassed).toBe(true);
  });

  it("identifies residual environment prose that the executable gate cannot protect", () => {
    const report = ablation();
    expect(report.summary.unprotectedResidualProseScenarios).toBeGreaterThanOrEqual(4);
    expect(report.summary.unprotectedResidualProse).toBe(
      report.summary.unprotectedResidualProseScenarios,
    );
  });
});
