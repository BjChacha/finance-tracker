#!/usr/bin/env node
// CI gate: fails when agent-facing prose/config drifts from executable truth.
import path from "node:path";
import process from "node:process";
import { createRepoView } from "./repo-view.mjs";
import { runChecks } from "./rules.mjs";

const root = path.resolve(import.meta.dirname, "..", "..");
const args = process.argv.slice(2);
const asJson = args.includes("--json");
const ruleIndex = args.indexOf("--rule");
const onlyRule = ruleIndex >= 0 ? args[ruleIndex + 1] : null;

const view = createRepoView(root);
const result = runChecks(view);
const violations = onlyRule
  ? result.violations.filter((item) => item.policy === onlyRule)
  : result.violations;

if (asJson) {
  process.stdout.write(
    `${JSON.stringify({ ok: violations.length === 0, violations }, null, 2)}\n`,
  );
} else if (violations.length === 0) {
  console.log(
    `agent-guidance: ${result.entries.length} artifacts, all ${result.results ? Object.keys(result.results).length : 0} policies pass.`,
  );
} else {
  const byPolicy = new Map();
  for (const item of violations) {
    const bucket = byPolicy.get(item.policy) ?? [];
    bucket.push(item);
    byPolicy.set(item.policy, bucket);
  }
  for (const [policy, items] of byPolicy) {
    console.error(`\n[${policy}] ${items.length} violation(s)`);
    for (const item of items) {
      console.error(`  ${item.file}: ${item.message}`);
      if (item.hint) console.error(`    hint: ${item.hint}`);
    }
  }
  console.error(`\nagent-guidance: ${violations.length} violation(s).`);
}
process.exitCode = violations.length === 0 ? 0 : 1;
