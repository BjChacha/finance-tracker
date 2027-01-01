// Single source of truth for agent-facing policy: each rule names the
// executable enforcement (lint/config/type/Jest) that keeps the prose honest.
import { discoverArtifacts } from "./inventory.mjs";
import {
  checkExpoDocsVersion,
  checkMarkdownLinks,
  checkPlaceholders,
  checkProseBudget,
  checkReferences,
  checkRequiredGuidance,
  checkToolConfigs,
} from "./checks-core.mjs";
import {
  checkAdbHelper,
  checkBackupContract,
  checkBuildReleaseGuards,
  checkE2eParity,
  checkLlmUsageContract,
  checkReportsContract,
  checkStartupRunners,
  checkStateBoundaries,
  checkTagsContract,
  checkUpdateContract,
} from "./checks-domain.mjs";

export const POLICIES = [
  {
    id: "required-guidance",
    title: "Canonical entry points stay linked",
    statement: "AGENTS.md exposes the verification commands, Expo v57 docs, release/build env guards, backup version pointer, and adb helper.",
    enforcement: ["lint"],
    verify: (view) => checkRequiredGuidance(view),
  },
  {
    id: "prose-budget",
    title: "Prose stays a thin pointer layer",
    statement: "AGENTS.md <= 7000 bytes / 110 lines; CLAUDE.md only @AGENTS.md; OpenCode/Cursor configs are pointer-sized.",
    enforcement: ["lint"],
    verify: (view) => checkProseBudget(view),
  },
  {
    id: "expo-docs-version",
    title: "Expo docs URL matches installed SDK",
    statement: "The docs.expo.dev/versions/vN.0.0 URL in AGENTS.md matches the major version of dependencies.expo.",
    enforcement: ["lint"],
    verify: (view) => checkExpoDocsVersion(view),
  },
  {
    id: "guidance-references",
    title: "Every referenced path/script/symbol exists",
    statement: "Backticked repo paths, npm scripts, and camelCase symbols in active guidance resolve to real files, package.json scripts, or source identifiers.",
    enforcement: ["lint"],
    verify: (view, entries) => checkReferences(view, entries),
  },
  {
    id: "markdown-links",
    title: "Relative markdown links resolve",
    statement: "Agent-facing markdown links point at files that exist in the repository.",
    enforcement: ["lint"],
    verify: (view, entries) => checkMarkdownLinks(view, entries),
  },
  {
    id: "tool-configs",
    title: "Claude/Codex/OpenCode/Pi/Cursor configs are valid pointers",
    statement: "Settings/frontmatter/TOML/Pi lens/OpenCode/Cursor configs parse and delegate to AGENTS.md; Pi disables the broken Kotlin LSP and ignores native dirs.",
    enforcement: ["config", "lint"],
    verify: (view) => checkToolConfigs(view),
  },
  {
    id: "no-placeholders",
    title: "No template placeholder prose in agent docs",
    statement: "Project-owned agent/spec markdown contains no Trellis fill-in placeholder sections.",
    enforcement: ["lint"],
    verify: (view, entries) => checkPlaceholders(view, entries),
  },
  {
    id: "backup-contract",
    title: "Backup schema version and shape stay in sync",
    statement: "BACKUP_SCHEMA_VERSION equals max upgrader + 1 with a contiguous chain; v11->v12 adds tags:[] without touching notes; llm_usage never enters backups.",
    enforcement: ["test", "type", "lint"],
    testRefs: [
      "src/features/backup/__tests__/upgraders.test.ts",
      "src/features/backup/__tests__/schema.test.ts",
    ],
    verify: (view) => checkBackupContract(view),
  },
  {
    id: "tags-contract",
    title: "Tags are <=2-char entity fields, not note prefixes",
    statement: "MAX_TAG_CHARS=2; NL recognition injects tags:[SMART_TAG] and never writes 【智能识别】 to notes; TagChips is shared by row/search/form; migration is askable only on regular tabs.",
    enforcement: ["test", "lint"],
    testRefs: [
      "src/features/transactions/__tests__/tags.test.ts",
      "src/features/transactions/__tests__/smart-tag-migration.test.ts",
      "src/features/transactions/__tests__/smart-tag-migration-runner.test.tsx",
    ],
    verify: (view) => checkTagsContract(view),
  },
  {
    id: "startup-runner-guard",
    title: "Startup dialogs never land on shortcut flows",
    statement: "Any startup Runner that can show a dialog must exclude /quick-add-transaction and /natural-language-transaction; SmartTagMigrationRunner asks only on regular tabs.",
    enforcement: ["test", "lint"],
    testRefs: ["src/features/transactions/__tests__/smart-tag-migration-runner.test.tsx"],
    verify: (view) => checkStartupRunners(view),
  },
  {
    id: "llm-usage-contract",
    title: "LLM spend is separated by source and provider-free in UI",
    statement: "recordLLMUsage requires an explicit LLMUsageSource; recognition summary filters source='nl'; SmartRecognitionCard shows no provider name and keeps <10% one decimal.",
    enforcement: ["type", "test", "lint"],
    testRefs: [
      "src/features/llm-usage/__tests__/repository.test.ts",
      "src/features/llm-usage/__tests__/smart-recognition-card.test.tsx",
    ],
    verify: (view) => checkLlmUsageContract(view),
  },
  {
    id: "reports-contract",
    title: "Auto reports are cost-bounded",
    statement: "ReportsRunner fires after 12s/foreground; auto-generate handles only the latest closed month/quarter/year, skips empty and existing contract versions, backs off 6h on failure, runs once per day, and is single-flight.",
    enforcement: ["test", "lint"],
    testRefs: [
      "src/features/reports/__tests__/auto-generate.test.ts",
      "src/features/reports/__tests__/snapshot.test.ts",
      "src/features/reports/__tests__/llm-payload.test.ts",
    ],
    verify: (view) => checkReportsContract(view),
  },
  {
    id: "update-contract",
    title: "Update check has REST + release-page fallback",
    statement: "checker.ts sends User-Agent, falls back to the 302 release page when api.github.com is blocked, and derives the APK URL from the asset naming contract; both paths failing is an error.",
    enforcement: ["test", "lint"],
    testRefs: ["src/features/update/__tests__/checker.test.ts"],
    verify: (view) => checkUpdateContract(view),
  },
  {
    id: "build-release-guard",
    title: "Build inlines the key; release is manual and clean-tree only",
    statement: "build-apk validates/inlines EXPO_PUBLIC_DEEPSEEK_API_KEY before Gradle and aborts if the bundle lacks it; release has no lifecycle auto-trigger, requires clean git, and keeps app/package versions synced.",
    enforcement: ["test", "config", "lint"],
    testRefs: [
      "src/features/update/__tests__/release-lib.test.mjs",
      "src/__tests__/build-release-guard.test.mjs",
    ],
    verify: (view) => checkBuildReleaseGuards(view),
  },
  {
    id: "e2e-doc-parity",
    title: "E2E suite scripts and docs agree",
    statement: "Every e2e/suites/tc-qa-*.sh appears in e2e/README.md, docs/smoke-quick-add.md has a heading and checklist row for its TC_ID, and claimed counts match the real suite count.",
    enforcement: ["lint"],
    verify: (view) => checkE2eParity(view),
  },
  {
    id: "state-boundaries",
    title: "UI does not reach into the database",
    statement: "app/ routes and feature components never value-import @/db/*; only app/_layout.tsx (migration gate) and type-only imports are exempt.",
    enforcement: ["lint"],
    verify: (view) => checkStateBoundaries(view),
  },
  {
    id: "adb-helper",
    title: "ADB path lives in an executable helper",
    statement: "scripts/adb.mjs resolves adb via ADB/ANDROID_HOME/SDK defaults so guidance does not hardcode per-shell paths.",
    enforcement: ["test", "lint"],
    testRefs: ["src/__tests__/adb.test.mjs"],
    verify: (view) => checkAdbHelper(view),
  },
];

export function runChecks(view) {
  const entries = discoverArtifacts(view);
  const violations = [];
  const results = {};
  for (const policy of POLICIES) {
    let found;
    try {
      found = policy.verify(view, entries) ?? [];
    } catch (error) {
      found = [
        {
          policy: policy.id,
          file: "(checker)",
          message: `检查器异常: ${error instanceof Error ? error.message : String(error)}`,
          hint: "",
        },
      ];
    }
    results[policy.id] = found;
    violations.push(...found.map((item) => ({ ...item, policy: policy.id })));
  }
  return { entries, violations, results };
}

export function policyMatrix() {
  return POLICIES.map(({ id, title, statement, enforcement, testRefs }) => ({
    id,
    title,
    statement,
    enforcement,
    testRefs: testRefs ?? [],
  }));
}
