// Domain invariants extracted from AGENTS.md, Trellis specs and design docs.
// Each check is pure over a RepoView so tests can mutate inputs in memory.
import { parseSetLiteral } from "./util.mjs";

function v(policy, file, message, hint = "") {
  return { policy, file, message, hint };
}

export function checkBackupContract(view) {
  const violations = [];
  const versionText = view.read("src/db/backup-version.ts") ?? "";
  const version = Number(/BACKUP_SCHEMA_VERSION\s*=\s*(\d+)/.exec(versionText)?.[1]);
  const upgradersText = view.read("src/features/backup/upgraders.ts") ?? "";
  const keys = [...upgradersText.matchAll(/^\s*(\d+):\s*\(/gm)].map((m) => Number(m[1]));
  const max = keys.length ? Math.max(...keys) : 0;
  if (!Number.isInteger(version) || version < 1) {
    violations.push(v("backup-contract", "src/db/backup-version.ts", "无法解析 BACKUP_SCHEMA_VERSION"));
  } else {
    if (max + 1 !== version) {
      violations.push(v("backup-contract", "src/features/backup/upgraders.ts", `最高升级函数是 v${max}→v${max + 1}，与 BACKUP_SCHEMA_VERSION=${version} 不一致`));
    }
    for (let k = 1; k < version; k++) {
      if (!keys.includes(k)) {
        violations.push(v("backup-contract", "src/features/backup/upgraders.ts", `备份升级链缺少 v${k}→v${k + 1}`));
      }
    }
  }
  const schemaText = view.read("src/features/backup/schema.ts") ?? "";
  const repositoryText = view.read("src/features/backup/repository.ts") ?? "";
  if (/llmUsage|llm_usage/.test(schemaText) || /llmUsage|llm_usage/.test(repositoryText)) {
    violations.push(v("backup-contract", "src/features/backup", "llm_usage 是设备本地账本，不得进入备份 schema/仓储"));
  }
  if (!/tags:\s*z\.array\(z\.string\(\)\)/.test(schemaText)) {
    violations.push(v("backup-contract", "src/features/backup/schema.ts", "transactions 备份行缺少 tags 数组校验"));
  }
  const upgradersV12 = /^\s*11:\s*\(/m.test(upgradersText) && /schemaVersion:\s*12[\s\S]*?tags/.test(upgradersText);
  if (!upgradersV12) {
    violations.push(v("backup-contract", "src/features/backup/upgraders.ts", "v11→v12 必须只补 tags: []，不改写备注"));
  }
  const agents = view.read("AGENTS.md") ?? "";
  if (!agents.includes("src/db/backup-version.ts")) {
    violations.push(v("backup-contract", "AGENTS.md", "AGENTS.md 必须指向 src/db/backup-version.ts 作为当前备份版本唯一来源，而不是硬编码版本号"));
  }
  return violations;
}

export function checkTagsContract(view) {
  const violations = [];
  const tagsText = view.read("src/features/transactions/tags.ts") ?? "";
  if (!/MAX_TAG_CHARS\s*=\s*2\b/.test(tagsText)) {
    violations.push(v("tags-contract", "src/features/transactions/tags.ts", "标签最大字数必须保持 2"));
  }
  for (const symbol of ["SMART_TAG", "sanitizeTags", "LEGACY_SMART_NOTE_PREFIX"]) {
    if (!new RegExp(`export\\s+(?:const|function)\\s+${symbol}\\b`).test(tagsText)) {
      violations.push(v("tags-contract", "src/features/transactions/tags.ts", `缺少导出 ${symbol}`));
    }
  }
  for (const file of view.listFiles("src/features/transactions/natural-language").filter((p) => !p.includes("/__tests__/"))) {
    const text = view.read(file) ?? "";
    if (text.includes("LEGACY_SMART_NOTE_PREFIX") || text.includes("【智能识别】")) {
      violations.push(v("tags-contract", file, "一句话识别不得再把「【智能识别】」写进备注；走 tags + SMART_TAG"));
    }
  }
  const reviewItems = view.read("src/features/transactions/natural-language/review-items.ts") ?? "";
  if (!/tags:\s*\[SMART_TAG\]/.test(reviewItems)) {
    violations.push(v("tags-contract", "src/features/transactions/natural-language/review-items.ts", "识别草稿必须注入 tags: [SMART_TAG]"));
  }
  for (const file of [
    "src/features/transactions/components/TransactionRow.tsx",
    "src/features/transactions/components/transaction-search-results.tsx",
    "src/features/transactions/components/TransactionForm.tsx",
  ]) {
    const text = view.read(file) ?? "";
    if (!text.includes("TagChips")) {
      violations.push(v("tags-contract", file, "标签展示必须复用 TagChips"));
    }
  }
  const runnerText = view.read("src/features/transactions/SmartTagMigrationRunner.tsx") ?? "";
  const routes = parseSetLiteral(runnerText, "ASKABLE_ROUTES");
  if (!routes) {
    violations.push(v("tags-contract", "src/features/transactions/SmartTagMigrationRunner.tsx", "无法解析 ASKABLE_ROUTES 路由白名单"));
  } else {
    for (const expected of ["/", "/ledger", "/personal-assets", "/profile"]) {
      if (!routes.includes(expected)) {
        violations.push(v("tags-contract", "src/features/transactions/SmartTagMigrationRunner.tsx", `ASKABLE_ROUTES 缺少常规页签 ${expected}`));
      }
    }
    for (const forbidden of ["/quick-add-transaction", "/natural-language-transaction"]) {
      if (routes.includes(forbidden)) {
        violations.push(v("tags-contract", "src/features/transactions/SmartTagMigrationRunner.tsx", `ASKABLE_ROUTES 不得包含快捷方式路由 ${forbidden}`));
      }
    }
  }
  return violations;
}

export function checkStartupRunners(view) {
  const violations = [];
  const runners = view
    .listFiles("src/features")
    .filter((file) => file.endsWith("Runner.tsx") && !file.includes("/__tests__/"));
  for (const file of runners) {
    const text = view.read(file) ?? "";
    if (!/showDialog|Alert\.alert|<Modal/.test(text)) continue;
    const askable = parseSetLiteral(text, "ASKABLE_ROUTES");
    const skip = parseSetLiteral(text, "SKIP_ROUTES");
    if (askable) {
      if (askable.some((route) => route.includes("quick-add") || route.includes("natural-language"))) {
        violations.push(v("startup-runner-guard", file, "ASKABLE_ROUTES 不得包含快捷方式路由"));
      }
    } else if (skip) {
      for (const route of ["/quick-add-transaction", "/natural-language-transaction"]) {
        if (!skip.includes(route)) {
          violations.push(v("startup-runner-guard", file, `带弹窗的启动 Runner 的 SKIP_ROUTES 必须包含 ${route}`));
        }
      }
    } else {
      violations.push(v("startup-runner-guard", file, "带弹窗的启动 Runner 必须用 ASKABLE_ROUTES 或 SKIP_ROUTES 排除快捷方式路由"));
    }
  }
  const layout = view.read("app/_layout.tsx") ?? "";
  if (!layout.includes("<SmartTagMigrationRunner")) {
    violations.push(v("startup-runner-guard", "app/_layout.tsx", "SmartTagMigrationRunner 未挂载到根布局"));
  }
  return violations;
}

export function checkLlmUsageContract(view) {
  const violations = [];
  const schema = view.read("src/db/schema.ts") ?? "";
  const unionMatch = /export type LLMUsageSource\s*=\s*([\s\S]*?);/.exec(schema);
  const sources = unionMatch ? [...unionMatch[1].matchAll(/["']([a-z_]+)["']/g)].map((m) => m[1]) : [];
  for (const expected of ["nl", "report"]) {
    if (!sources.includes(expected)) {
      violations.push(v("llm-usage-contract", "src/db/schema.ts", `LLMUsageSource 缺少数值 ${expected}`));
    }
  }
  const repository = view.read("src/features/llm-usage/repository.ts") ?? "";
  if (!/export async function recordLLMUsage\(\s*source:\s*LLMUsageSource\s*,/.test(repository)) {
    violations.push(v("llm-usage-contract", "src/features/llm-usage/repository.ts", "recordLLMUsage 必须把 source 作为必填首参（类型强制显式传用途）"));
  }
  if (!/eq\(llmUsage\.source,\s*["']nl["']\)/.test(repository)) {
    violations.push(v("llm-usage-contract", "src/features/llm-usage/repository.ts", "识别统计必须显式过滤 source='nl'，报告等花费不得混入"));
  }
  for (const file of view.listFiles("src").filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes("/__tests__/"))) {
    const text = view.read(file) ?? "";
    for (const line of text.split(/\r?\n/)) {
      if (!line.includes("recordLLMUsage(")) continue;
      const trimmed = line.trim();
      if (trimmed.startsWith("*") || trimmed.startsWith("//") || trimmed.includes("function recordLLMUsage")) continue;
      const literal = /recordLLMUsage\(\s*(?:'([a-z_]+)'|"([a-z_]+)")/.exec(line);
      if (!literal) {
        violations.push(v("llm-usage-contract", file, "所有 recordLLMUsage 调用方必须显式传入用途常量作为首参", line.trim()));
      } else if (sources.length && !sources.includes(literal[1] ?? literal[2])) {
        violations.push(v("llm-usage-contract", file, `recordLLMUsage 首参 ${literal[1] ?? literal[2]} 不在 LLMUsageSource 中`));
      }
    }
  }
  const card = view.read("src/features/llm-usage/smart-recognition-card.tsx") ?? "";
  if (!card.includes("formatSharePercent")) {
    violations.push(v("llm-usage-contract", "src/features/llm-usage/smart-recognition-card.tsx", "缺少 formatSharePercent"));
  }
  if (/deepseek/i.test(card)) {
    violations.push(v("llm-usage-contract", "src/features/llm-usage/smart-recognition-card.tsx", "界面代码不得出现模型服务商名"));
  }
  const zh = view.read("src/i18n/zh.ts") ?? "";
  if (/deepseek/i.test(zh)) {
    violations.push(v("llm-usage-contract", "src/i18n/zh.ts", "用户可见文案不得出现模型服务商名"));
  }
  return violations;
}

export function checkReportsContract(view) {
  const violations = [];
  const runner = view.read("src/features/reports/ReportsRunner.tsx") ?? "";
  if (!runner.includes("runAutoReportsIfNeeded") || !/12_000|12000/.test(runner)) {
    violations.push(v("reports-contract", "src/features/reports/ReportsRunner.tsx", "ReportsRunner 必须在启动延迟 12s 后触发 runAutoReportsIfNeeded"));
  }
  const auto = view.read("src/features/reports/auto-generate.ts") ?? "";
  for (const [needle, label] of [
    [/6\s*\*\s*60\s*\*\s*60\s*\*\s*1000/, "失败退避 6 小时"],
    [/lastSuccessDay/, "同一天最多成功跑一次"],
    [/inFlight/, "并发互斥"],
    [/closedPeriodSelections/, "只处理最近一个已结束周期"],
    [/getReport/, "已有同契约报告则跳过"],
    [/buildReportSnapshot/, "无交易周期跳过"],
  ]) {
    if (!needle.test(auto)) violations.push(v("reports-contract", "src/features/reports/auto-generate.ts", `自动报告缺少约束：${label}`));
  }
  if (!view.exists("src/features/reports/analysis-contract.ts") || !view.exists("src/features/reports/components/report-detail.tsx")) {
    violations.push(v("reports-contract", "src/features/reports", "契约/渲染文件缺失"));
  }
  if (!(view.read("src/features/reports/labels.ts") ?? "").includes("systemPrompt")) {
    violations.push(v("reports-contract", "src/features/reports/labels.ts", "缺少 systemPrompt"));
  }
  return violations;
}

export function checkUpdateContract(view) {
  const violations = [];
  const checker = view.read("src/features/update/checker.ts") ?? "";
  for (const needle of ["LATEST_RELEASE_PAGE", "fetchLatestReleaseFromPage", "fetchLatestReleaseFromApi", "apkDownloadUrl", "User-Agent"]) {
    if (!checker.includes(needle)) {
      violations.push(v("update-contract", "src/features/update/checker.ts", `更新检查缺少双路径/UA 约束：${needle}`));
    }
  }
  const tests = view.read("src/features/update/__tests__/checker.test.ts") ?? "";
  for (const phrase of ["falls back to the release page", "sends a User-Agent", "neither path works"]) {
    if (!tests.includes(phrase)) {
      violations.push(v("update-contract", "src/features/update/__tests__/checker.test.ts", `缺少行为测试：${phrase}`));
    }
  }
  return violations;
}

export function checkBuildReleaseGuards(view) {
  const violations = [];
  const build = view.read("scripts/build-apk.mjs") ?? "";
  for (const needle of ["EXPO_PUBLIC_DEEPSEEK_API_KEY", "ALLOW_MISSING_DEEPSEEK_KEY", "rmSync(generatedBundle", "bundle.includes(key.trim())"]) {
    if (!build.includes(needle)) {
      violations.push(v("build-release-guard", "scripts/build-apk.mjs", `构建脚本缺少保护：${needle}`));
    }
  }
  const credentials = view.read("scripts/credentials.mjs") ?? "";
  if (!credentials.includes(".finance-tracker") || !credentials.includes("credentials.json")) {
    violations.push(v("build-release-guard", "scripts/credentials.mjs", "凭据文件必须位于仓库外 ~/.finance-tracker/credentials.json"));
  }
  const pkg = view.readJson("package.json");
  const app = view.readJson("app.json");
  if (!pkg?.scripts?.release || !pkg?.scripts?.["build:apk"]) {
    violations.push(v("build-release-guard", "package.json", "缺少 build:apk / release npm scripts"));
  }
  for (const [name, command] of Object.entries(pkg?.scripts ?? {})) {
    if (/^(pre|post)?(version|publish|prepare|pack|install)$/.test(name) && /release/.test(command)) {
      violations.push(v("build-release-guard", "package.json", `生命周期脚本 ${name} 会自动触发 release`));
    }
  }
  if (!app?.expo?.version || !pkg?.version || app.expo.version !== pkg.version) {
    violations.push(v("build-release-guard", "app.json/package.json", `版本号不一致：app.json=${app?.expo?.version} package.json=${pkg?.version}`));
  }
  if (!(Number(app?.expo?.android?.versionCode) >= 1)) {
    violations.push(v("build-release-guard", "app.json", "android.versionCode 必须为正整数"));
  }
  const release = view.read("scripts/release.mjs") ?? "";
  if (!release.includes("--porcelain")) {
    violations.push(v("build-release-guard", "scripts/release.mjs", "发布脚本必须在脏工作区时拒绝执行"));
  }
  const gitignore = view.read(".gitignore") ?? "";
  if (!/^\.env$/m.test(gitignore) || !/\.env\*\.local/.test(gitignore)) {
    violations.push(v("build-release-guard", ".gitignore", ".env* 必须被 gitignore 拦截"));
  }
  return violations;
}

export function checkE2eParity(view) {
  const violations = [];
  const suites = view.listFiles("e2e/suites").filter((p) => /tc-qa-.*\.sh$/.test(p));
  const ids = new Map();
  for (const suite of suites) {
    const text = view.read(suite) ?? "";
    const id = /TC_ID="([^"]+)"/.exec(text)?.[1];
    if (!id) {
      violations.push(v("e2e-doc-parity", suite, "suite 未声明 TC_ID"));
      continue;
    }
    ids.set(suite.split("/").at(-1), id);
  }
  const readme = view.read("e2e/README.md") ?? "";
  const listed = new Set();
  for (const line of readme.split(/\r?\n/)) {
    if (!line.startsWith("|")) continue;
    const filename = /`(tc-qa-[^`]+\.sh)`/.exec(line)?.[1];
    if (filename) listed.add(filename);
  }
  for (const file of ids.keys()) {
    if (!listed.has(file)) violations.push(v("e2e-doc-parity", "e2e/README.md", `用例清单缺少 suite: ${file}`));
  }
  for (const file of listed) {
    if (!ids.has(file)) violations.push(v("e2e-doc-parity", "e2e/README.md", `文档列出了不存在的 suite: ${file}`));
  }
  for (const line of readme.split(/\r?\n/)) {
    if (!/条用例|跑全部\s*\d+\s*条/.test(line)) continue;
    const claimed = Number(/(\d+)\s*条/.exec(line)?.[1]);
    if (claimed && claimed !== suites.length) {
      violations.push(v("e2e-doc-parity", "e2e/README.md", `用例数量描述 ${claimed} 与实际 ${suites.length} 不一致`, line.trim()));
    }
  }
  const smoke = view.read("docs/smoke-quick-add.md") ?? "";
  for (const id of ids.values()) {
    const suffix = id.replace(/^TC-QA-/, "");
    if (!new RegExp(`^#{2,4}\\s+TC-QA-${suffix}\\b`, "m").test(smoke)) {
      violations.push(v("e2e-doc-parity", "docs/smoke-quick-add.md", `缺少用例章节: ${id}`));
    }
    if (!new RegExp(`\\|\\s*${id}\\s*\\|`).test(smoke)) {
      violations.push(v("e2e-doc-parity", "docs/smoke-quick-add.md", `执行检查清单缺少用例行: ${id}`));
    }
  }
  return violations;
}

export function checkStateBoundaries(view) {
  const violations = [];
  const files = [
    ...view.listFiles("app").filter((f) => f.endsWith(".tsx")),
    ...view.listFiles("src/features").filter((f) => f.includes("/components/") && f.endsWith(".tsx")),
  ];
  for (const file of files) {
    if (file === "app/_layout.tsx") continue;
    const text = view.read(file) ?? "";
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*import\s+type\b/.test(line)) continue;
      if (/from\s+["']@\/db\/(client|schema)(?:\/|["'])/.test(line)) {
        violations.push(v("state-boundaries", file, "UI 不得直接访问 @/db/client 或 @/db/schema（仅 app/_layout.tsx 迁移门与 import type 例外；account-types 等纯常量不在此限）", line.trim()));
      }
    }
  }
  return violations;
}

export function checkAdbHelper(view) {
  const violations = [];
  const adb = view.read("scripts/adb.mjs");
  if (adb === null) {
    violations.push(v("adb-helper", "scripts/adb.mjs", "缺少跨 shell 的 adb 路径解析脚本"));
  } else {
    for (const needle of ["resolveAdbPath", "ANDROID_HOME", "adb.exe"]) {
      if (!adb.includes(needle)) violations.push(v("adb-helper", "scripts/adb.mjs", `adb 助手缺少 ${needle}`));
    }
  }
  const agents = view.read("AGENTS.md") ?? "";
  if (!agents.includes("scripts/adb.mjs")) {
    violations.push(v("adb-helper", "AGENTS.md", "AGENTS.md 必须指向 scripts/adb.mjs，而不是重复硬编码各 shell 路径"));
  }
  return violations;
}
