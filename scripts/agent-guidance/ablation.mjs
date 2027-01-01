#!/usr/bin/env node
// Mutation/ablation harness for the agent-guidance gate.
//
// Every mutation edits a repository file in a read-only overlay; nothing is
// written to the working tree. A mutation "passes" when its target policy is
// violated. Control runs intentionally strip prose and assert the executable
// gate stays green, making explicit which text the gate can and cannot protect.
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { createRepoView } from "./repo-view.mjs";
import { POLICIES, runChecks } from "./rules.mjs";

function replaceAll(source, search, replacement) {
  if (!source.includes(search)) {
    throw new Error(`ablation mutation did not match: ${search}`);
  }
  return source.split(search).join(replacement);
}

function readRequired(view, file) {
  const text = view.read(file);
  if (text === null) throw new Error(`ablation baseline missing ${file}`);
  return text;
}

function updateJson(view, file, mutate) {
  const parsed = JSON.parse(readRequired(view, file));
  mutate(parsed);
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

function minimalAgents(view) {
  const major = /(\d+)/.exec(view.readJson("package.json")?.dependencies?.expo ?? "")?.[1] ?? "57";
  return [
    "# Finance Tracker agent policy",
    "",
    "Executable pointers only:",
    "",
    "`npm run typecheck` `npm test` `npm run check:agent`",
    `Expo docs: https://docs.expo.dev/versions/v${major}.0.0/`,
    "Build: `npm run build:apk` with `EXPO_PUBLIC_DEEPSEEK_API_KEY` (or `ALLOW_MISSING_DEEPSEEK_KEY=1`).",
    "Release is manual: `npm run release`.",
    "Backup version source: `src/db/backup-version.ts`.",
    "ADB helper: `scripts/adb.mjs`.",
    "",
  ].join("\n");
}

export function buildScenarios(view) {
  const agents = readRequired(view, "AGENTS.md");
  const mutations = [
    {
      id: "agents-missing-verification-pointer",
      policy: "required-guidance",
      description: "Remove `npm run typecheck` from AGENTS.md",
      overrides: { "AGENTS.md": replaceAll(agents, "npm run typecheck", "typecheck") },
    },
    {
      id: "agents-over-prose-budget",
      policy: "prose-budget",
      description: "Inflate AGENTS.md beyond the byte budget",
      overrides: { "AGENTS.md": `${agents}\n${"x".repeat(7200)}\n` },
    },
    {
      id: "expo-major-bumped-without-docs-url",
      policy: "expo-docs-version",
      description: "Change dependencies.expo to the next major without updating the docs URL",
      overrides: {
        "package.json": updateJson(view, "package.json", (pkg) => {
          pkg.dependencies.expo = "~99.0.0";
        }),
      },
    },
    {
      id: "agents-points-at-missing-file",
      policy: "guidance-references",
      description: "Append a backticked path that does not exist to AGENTS.md",
      overrides: { "AGENTS.md": `${agents}\nSee \`src/this-file-does-not-exist.ts\`.\n` },
    },
    {
      id: "agents-broken-markdown-link",
      policy: "markdown-links",
      description: "Append a broken relative markdown link to AGENTS.md",
      overrides: { "AGENTS.md": `${agents}\n[missing](docs/this-report-does-not-exist.md)\n` },
    },
    {
      id: "claude-check-agent-uses-nonexistent-lint",
      policy: "tool-configs",
      description: "Replace the real verification command with `npm run lint` in a Claude check agent",
      overrides: {
        ".claude/agents/trellis-check.md": replaceAll(
          readRequired(view, ".claude/agents/trellis-check.md"),
          "npm run check:agent",
          "npm run lint",
        ),
      },
    },
    {
      id: "opencode-drops-agents-instruction",
      policy: "tool-configs",
      description: "Remove AGENTS.md from OpenCode instructions",
      overrides: {
        "opencode.json": `${JSON.stringify({ $schema: "https://opencode.ai/config.json", instructions: [] }, null, 2)}\n`,
      },
    },
    {
      id: "spec-placeholder-reintroduced",
      policy: "no-placeholders",
      description: "Reintroduce a Trellis placeholder into a project-owned spec",
      overrides: {
        ".trellis/spec/backend/index.md": `${readRequired(view, ".trellis/spec/backend/index.md")}\n(To be filled by the team)\n`,
      },
    },
    {
      id: "backup-version-without-upgrader",
      policy: "backup-contract",
      description: "Bump BACKUP_SCHEMA_VERSION without adding a matching upgrader",
      overrides: {
        "src/db/backup-version.ts": readRequired(view, "src/db/backup-version.ts").replace(
          /BACKUP_SCHEMA_VERSION\s*=\s*\d+/,
          "BACKUP_SCHEMA_VERSION = 999",
        ),
      },
    },
    {
      id: "tag-max-length-drifts",
      policy: "tags-contract",
      description: "Relax MAX_TAG_CHARS from 2 to 5",
      overrides: {
        "src/features/transactions/tags.ts": readRequired(view, "src/features/transactions/tags.ts").replace(
          /MAX_TAG_CHARS\s*=\s*2/,
          "MAX_TAG_CHARS = 5",
        ),
      },
    },
    {
      id: "startup-runner-unmounted",
      policy: "startup-runner-guard",
      description: "Remove SmartTagMigrationRunner from the root layout",
      overrides: {
        "app/_layout.tsx": replaceAll(
          readRequired(view, "app/_layout.tsx"),
          "<SmartTagMigrationRunner",
          "<RemovedSmartTagMigrationRunner",
        ),
      },
    },
    {
      id: "llm-summary-mixes-report-spend",
      policy: "llm-usage-contract",
      description: "Make the recognition summary count report spend instead of nl spend",
      overrides: {
        "src/features/llm-usage/repository.ts": readRequired(view, "src/features/llm-usage/repository.ts").replace(
          /eq\(llmUsage\.source,\s*["']nl["']\)/,
          'eq(llmUsage.source, "report")',
        ),
      },
    },
    {
      id: "reports-backoff-shortened",
      policy: "reports-contract",
      description: "Shorten report failure backoff from six hours to one minute",
      overrides: {
        "src/features/reports/auto-generate.ts": replaceAll(
          readRequired(view, "src/features/reports/auto-generate.ts"),
          "6 * 60 * 60 * 1000",
          "60 * 1000",
        ),
      },
    },
    {
      id: "update-fallback-removed",
      policy: "update-contract",
      description: "Rename the release-page fallback so the REST 403 path has no fallback",
      overrides: {
        "src/features/update/checker.ts": replaceAll(
          readRequired(view, "src/features/update/checker.ts"),
          "fetchLatestReleaseFromPage",
          "fetchLatestReleaseFromMirror",
        ),
      },
    },
    {
      id: "build-bundle-key-assertion-removed",
      policy: "build-release-guard",
      description: "Remove the assertion that the built JS bundle contains the API key",
      overrides: {
        "scripts/build-apk.mjs": replaceAll(
          readRequired(view, "scripts/build-apk.mjs"),
          "bundle.includes(key.trim())",
          "true",
        ),
      },
    },
    {
      id: "e2e-doc-heading-drifts",
      policy: "e2e-doc-parity",
      description: "Rename TC-QA-E7 in the smoke doc so it no longer matches the suite script",
      overrides: {
        "docs/smoke-quick-add.md": replaceAll(
          readRequired(view, "docs/smoke-quick-add.md"),
          "#### TC-QA-E7",
          "#### TC-QA-EX",
        ),
      },
    },
    {
      id: "ui-imports-database-client",
      policy: "state-boundaries",
      description: "Add a value import of @/db/client into an app route",
      overrides: {
        "app/stats.tsx": `${readRequired(view, "app/stats.tsx")}\nimport { db } from "@/db/client";\n`,
      },
    },
    {
      id: "adb-helper-drops-resolver",
      policy: "adb-helper",
      description: "Rename resolveAdbPath in scripts/adb.mjs",
      overrides: {
        "scripts/adb.mjs": replaceAll(readRequired(view, "scripts/adb.mjs"), "resolveAdbPath", "findAdbPath"),
      },
    },
  ];

  const controls = [
    {
      id: "minimal-pointer-only-agents",
      kind: "passes-without-prose",
      description: "Replace AGENTS.md with only the required executable pointers",
      overrides: { "AGENTS.md": minimalAgents(view) },
    },
    {
      id: "spec-bodies-collapsed-to-pointers",
      kind: "passes-without-prose",
      description: "Collapse every active .trellis/spec/*.md body to a one-line pointer",
      overrides: Object.fromEntries(
        view
          .listFiles(".trellis/spec")
          .filter((file) => file.endsWith(".md"))
          .map((file) => [file, "# Spec\n\nSee `AGENTS.md` and run `npm run check:agent`.\n"]),
      ),
    },
    {
      id: "remove-hyperos-sideload-knowledge",
      kind: "unprotected-residual-prose",
      description: "Delete the HyperOS installer dialog caveat from AGENTS.md",
      overrides: {
        "AGENTS.md": agents
          .split(/\r?\n/)
          .filter((line) => !line.includes("ICP 备案"))
          .join("\n"),
      },
    },
    {
      id: "remove-github-403-proxy-knowledge",
      kind: "unprotected-residual-prose",
      description: "Delete the proxy/403 explanation from AGENTS.md",
      overrides: {
        "AGENTS.md": agents
          .split(/\r?\n/)
          .filter((line) => !line.includes("tun0"))
          .join("\n"),
      },
    },
    {
      id: "remove-adb-msys-quirks",
      kind: "unprotected-residual-prose",
      description: "Delete the Windows/MSYS adb quirks line from AGENTS.md",
      overrides: {
        "AGENTS.md": agents
          .split(/\r?\n/)
          .filter((line) => !line.includes("MSYS_NO_PATHCONV"))
          .join("\n"),
      },
    },
    {
      id: "remove-perfetto-method",
      kind: "unprotected-residual-prose",
      description: "Delete the perfetto/atrace tracing recipe from AGENTS.md",
      overrides: {
        "AGENTS.md": agents
          .split(/\r?\n/)
          .filter((line) => !line.includes("perfetto"))
          .join("\n"),
      },
    },
  ];

  return { mutations, controls };
}

function policyHits(result, policyId) {
  return result.results[policyId] ?? [];
}

export function runAblation(root, options = {}) {
  const view = options.view ?? createRepoView(root, options.overrides);
  const baseline = runChecks(view);
  const { mutations, controls } = buildScenarios(view);

  const scenarios = mutations.map((scenario) => {
    const run = runChecks(createRepoView(root, scenario.overrides));
    const hits = policyHits(run, scenario.policy);
    return {
      id: scenario.id,
      policy: scenario.policy,
      description: scenario.description,
      detected: hits.length > 0,
      policyViolations: hits.length,
      totalViolations: run.violations.length,
    };
  });

  const controlResults = controls.map((control) => {
    const run = runChecks(createRepoView(root, control.overrides));
    return {
      id: control.id,
      kind: control.kind,
      description: control.description,
      passed: run.violations.length === 0,
      violations: run.violations.length,
    };
  });

  const detected = scenarios.filter((item) => item.detected).length;
  const residual = controlResults.filter((item) => item.kind === "unprotected-residual-prose");
  const proseControls = controlResults.filter((item) => item.kind === "passes-without-prose");

  return {
    baseline: {
      ok: baseline.violations.length === 0,
      artifacts: baseline.entries.length,
      policies: POLICIES.length,
      violations: baseline.violations.length,
    },
    scenarios,
    controls: controlResults,
    summary: {
      totalPolicies: POLICIES.length,
      mutationScenarios: scenarios.length,
      detected,
      detectionRate: scenarios.length === 0 ? 0 : detected / scenarios.length,
      allMutationsDetected: detected === scenarios.length,
      proseControlsPassed: proseControls.every((item) => item.passed),
      unprotectedResidualProse: residual.filter((item) => item.passed).length,
      unprotectedResidualProseScenarios: residual.length,
    },
  };
}

function printHuman(result) {
  console.log(`baseline: ok=${result.baseline.ok} artifacts=${result.baseline.artifacts} policies=${result.baseline.policies}`);
  console.log(`mutations: ${result.summary.detected}/${result.summary.mutationScenarios} detected`);
  for (const scenario of result.scenarios) {
    console.log(`  ${scenario.detected ? "DETECTED" : "MISSED  "} [${scenario.policy}] ${scenario.id}`);
  }
  console.log("controls:");
  for (const control of result.controls) {
    console.log(`  ${control.passed ? "PASS" : "FAIL"} [${control.kind}] ${control.id}`);
  }
}

function main() {
  const root = path.resolve(import.meta.dirname, "..", "..");
  const result = runAblation(root);
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    printHuman(result);
  }
  process.exitCode = result.baseline.ok && result.summary.allMutationsDetected ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
