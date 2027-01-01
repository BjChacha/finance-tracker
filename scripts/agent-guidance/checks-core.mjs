// Structural checks that keep tool configs, links, references and prose
// budgets honest. Domain invariants live in checks-domain.mjs.
import path from "node:path";
import { backticked, frontmatterOf, linesOf, parseSetLiteral, tryParseJson } from "./util.mjs";

const ROOT_PREFIXES = [
  "src/",
  "app/",
  "scripts/",
  "docs/",
  "e2e/",
  "modules/",
  "debug/",
  ".claude/",
  ".codex/",
  ".trellis/",
  "android/",
  "design/",
];
const FILE_EXT = /\.(?:json|md|mdc|ts|tsx|mjs|js|py|sh|yaml|yml|toml|sql|kt|png)$/;

function v(policy, file, message, hint = "") {
  return { policy, file, message, hint };
}

function isRepoPath(token, allowBareBasename = true) {
  if (!token) return false;
  if (token.includes("...") || /[<>{}$*\s]/.test(token)) return false;
  if (/^(\/|~|[A-Za-z]:[\\/]|https?:)/.test(token)) return false;
  const base = token.replace(/[:#].*$/, "");
  if (ROOT_PREFIXES.some((prefix) => base.startsWith(prefix))) return true;
  if (allowBareBasename && /^[A-Za-z0-9_][\w.-]*\.(?:json|md|mdc|ts|tsx|mjs|js|py|sh|yaml|yml|toml|sql|kt|png)$/.test(base) && !base.includes("/")) return true;
  return false;
}

function looksLikeCamelSymbol(token) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*(?:\(\))?$/.test(token)) return false;
  const name = token.replace(/\(\)$/, "");
  if (/^[A-Z0-9_]+$/.test(name)) return false;
  if (!/[A-Z]/.test(name)) return false;
  if (/^[A-Z][a-z]+$/.test(name)) return false;
  return /[a-z][A-Z]|[A-Z]{2}[a-z]|\(\)$/.test(token);
}

export function checkRequiredGuidance(view) {
  const violations = [];
  const agents = view.read("AGENTS.md");
  if (agents === null) return [v("required-guidance", "AGENTS.md", "AGENTS.md 缺失")];
  const required = [
    "npm run typecheck",
    "npm test",
    "npm run check:agent",
    "npm run build:apk",
    "npm run release",
    "docs.expo.dev/versions/v",
    "scripts/adb.mjs",
    "EXPO_PUBLIC_DEEPSEEK_API_KEY",
    "ALLOW_MISSING_DEEPSEEK_KEY",
    "src/db/backup-version.ts",
  ];
  for (const needle of required) {
    if (!agents.includes(needle)) {
      violations.push(v("required-guidance", "AGENTS.md", `缺少必需的可执行指针/命令：${needle}`));
    }
  }
  return violations;
}

export function checkProseBudget(view) {
  const violations = [];
  const agents = view.read("AGENTS.md") ?? "";
  const agentsBytes = Buffer.byteLength(agents, "utf8");
  const agentsLines = linesOf(agents).length;
  if (agentsBytes > 7000) {
    violations.push(v("prose-budget", "AGENTS.md", `AGENTS.md 为 ${agentsBytes} 字节，超过 7000 字节预算；把可验证规则下沉到测试/检查，只保留指针与不可编码知识`));
  }
  if (agentsLines > 110) {
    violations.push(v("prose-budget", "AGENTS.md", `AGENTS.md 为 ${agentsLines} 行，超过 110 行预算`));
  }
  const claude = (view.read("CLAUDE.md") ?? "").trim();
  if (claude !== "@AGENTS.md") {
    violations.push(v("prose-budget", "CLAUDE.md", "CLAUDE.md 必须只包含 `@AGENTS.md`，不得复制规则正文"));
  }
  const opencode = view.read("opencode.json");
  if (opencode && Buffer.byteLength(opencode, "utf8") > 600) {
    violations.push(v("prose-budget", "opencode.json", "opencode.json 超过 600 字节；只允许指针配置"));
  }
  const cursor = view.read(".cursor/rules/project.mdc");
  if (cursor) {
    if (Buffer.byteLength(cursor, "utf8") > 1500 || linesOf(cursor).length > 25) {
      violations.push(v("prose-budget", ".cursor/rules/project.mdc", "Cursor 规则必须是 ≤1500 字节 / ≤25 行的指针文件"));
    }
  }
  return violations;
}

export function checkExpoDocsVersion(view) {
  const violations = [];
  const pkg = view.readJson("package.json");
  const expo = pkg?.dependencies?.expo ?? "";
  const major = /(\d+)/.exec(expo)?.[1];
  const agents = view.read("AGENTS.md") ?? "";
  const docVersion = /docs\.expo\.dev\/versions\/v(\d+)\.0\.0/.exec(agents)?.[1];
  if (!major || !docVersion) {
    violations.push(v("expo-docs-version", "AGENTS.md", "AGENTS.md 必须写明与 package.json expo 主版本一致的版本文档 URL (docs.expo.dev/versions/vN.0.0)"));
  } else if (major !== docVersion) {
    violations.push(v("expo-docs-version", "AGENTS.md", `package.json 的 expo 主版本是 ${major}，但 AGENTS.md 指向 v${docVersion}.0.0 文档`, "升级 Expo 时同步更新 AGENTS.md 的版本文档链接"));
  }
  return violations;
}

export function checkReferences(view, entries) {
  const violations = [];
  const pkg = view.readJson("package.json") ?? {};
  const scripts = new Set(Object.keys(pkg.scripts ?? {}));
  const kotlinFiles = ["android", "modules"].flatMap((dir) =>
    view.listFiles(dir, { allowIgnored: true }).filter((file) => file.endsWith(".kt")),
  );
  const allFiles = [...new Set([...view.listFiles(""), ...kotlinFiles])];
  const basenames = new Set(allFiles.map((file) => path.posix.basename(file)));
  const docPaths = entries
    .filter((entry) =>
      entry.path === "AGENTS.md" ||
      entry.category === "root-instructions" ||
      entry.category === "cursor" ||
      entry.category === "opencode" ||
      (entry.category === "claude" && entry.kind === "plan") ||
      entry.path === "e2e/README.md" ||
      entry.path === "docs/smoke-quick-add.md" ||
      (entry.category === "docs" && entry.kind === "spec") ||
      (entry.category === "trellis" && entry.kind === "spec"),
    )
    .map((entry) => entry.path);

  for (const docPath of docPaths) {
    const text = view.read(docPath) ?? "";
    const historicalDoc = docPath.startsWith("docs/superpowers/") || docPath.startsWith(".claude/plans/");
    const allowBareBasename = !historicalDoc;
    for (const raw of backticked(text)) {
      const token = raw.trim();
      if (!token || token.length > 300) continue;
      const npmMatch = /^npm run ([A-Za-z0-9:_-]+)/.exec(token);
      if (npmMatch) {
        if (!scripts.has(npmMatch[1])) {
          violations.push(v("guidance-references", docPath, `引用了不存在的 npm script: ${npmMatch[1]}`));
        }
        continue;
      }
      const base = token.replace(/[:#].*$/, "");
      if (isRepoPath(token, allowBareBasename) && !view.exists(token) && !(!base.includes("/") && basenames.has(base))) {
        violations.push(v("guidance-references", docPath, `引用了不存在的路径: ${token}`));
      }
    }
  }

  const agents = view.read("AGENTS.md") ?? "";
  const sourceCache = [
    "src",
    "app",
    "scripts",
    "modules",
    "e2e",
  ].flatMap((dir) =>
    view
      .listFiles(dir, { allowIgnored: dir === "modules" })
      .filter((file) => /\.(ts|tsx|js|mjs|py|sh|kt|json)$/.test(file)),
  );
  for (const file of kotlinFiles) if (!sourceCache.includes(file)) sourceCache.push(file);
  const combined = [
    ...sourceCache.map((file) => view.read(file) ?? ""),
    view.read("app.json") ?? "",
    view.read("package.json") ?? "",
  ].join("\n");
  for (const raw of backticked(agents)) {
    const token = raw.trim();
    if (!looksLikeCamelSymbol(token)) continue;
    const name = token.replace(/\(\)$/, "");
    if (!new RegExp(`\\b${name}\\b`).test(combined)) {
      violations.push(v("guidance-references", "AGENTS.md", `引用了源码中不存在的符号: ${token}`));
    }
  }
  return violations;
}

export function checkMarkdownLinks(view, entries) {
  const violations = [];
  const linkRegex = /!?\[[^\]]*\]\(((?:[^()\s]|\([^()]*\))+)(?:\s+"[^"]*")?\)/g;
  for (const entry of entries) {
    if (!/\.(md|mdc)$/.test(entry.path)) continue;
    const text = (view.read(entry.path) ?? "").replace(/```[\s\S]*?```/g, "");
    let match;
    while ((match = linkRegex.exec(text))) {
      let target = match[1].replace(/^<|>$/g, "").trim();
      if (!target || /^(https?:|mailto:|#|data:)/.test(target)) continue;
      target = target.split("#")[0];
      if (!target || target.includes("...") || /[<>{}$]/.test(target)) continue;
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(entry.path), target));
      const fromRoot = path.posix.normalize(target.replace(/^\/+/, ""));
      const exists = (candidate) =>
        !candidate.startsWith("..") && (view.exists(candidate) || view.exists(candidate.replace(/\/$/, "")));
      if (!exists(resolved) && !exists(fromRoot)) {
        violations.push(v("markdown-links", entry.path, `失效的相对链接: ${target} → ${resolved}`));
      }
    }
  }
  return violations;
}

function checkFrontmatter(violations, pathName, text, expectedName, requireTools = false) {
  const fm = frontmatterOf(text);
  if (!fm) {
    violations.push(v("tool-configs", pathName, "缺少 YAML frontmatter"));
    return;
  }
  for (const key of ["name", "description"]) {
    if (!fm.fields[key]) violations.push(v("tool-configs", pathName, `frontmatter 缺少 ${key}`));
  }
  if (expectedName && fm.fields.name && fm.fields.name !== expectedName) {
    violations.push(v("tool-configs", pathName, `frontmatter name="${fm.fields.name}" 与路径名 "${expectedName}" 不一致`));
  }
  if (requireTools && !fm.fields.tools) {
    violations.push(v("tool-configs", pathName, "agent frontmatter 缺少 tools"));
  }
}

export function checkToolConfigs(view) {
  const violations = [];
  const requireProjectCommands = (pathName, text) => {
    for (const command of ["npm run typecheck", "npm test", "npm run check:agent"]) {
      if (!text.includes(command)) {
        violations.push(v("tool-configs", pathName, `实际执行/检查型 Agent 指令必须点名仓库验证命令: ${command}`));
      }
    }
    if (/project(?:'s)?\s+lint|npm run lint/i.test(text)) {
      violations.push(v("tool-configs", pathName, "仓库没有 lint script；不得要求 Agent 运行不存在的 lint 命令"));
    }
  };
  if (!view.exists("AGENTS.md")) violations.push(v("tool-configs", "AGENTS.md", "缺少规范入口 AGENTS.md"));
  if (!view.exists("CLAUDE.md")) violations.push(v("tool-configs", "CLAUDE.md", "缺少 Claude Code 入口 CLAUDE.md"));
  if (!view.exists("opencode.json")) violations.push(v("tool-configs", "opencode.json", "缺少 OpenCode 配置（应显式 instructions: [AGENTS.md]）"));
  if (!view.exists(".cursor/rules/project.mdc")) violations.push(v("tool-configs", ".cursor/rules/project.mdc", "缺少 Cursor 指针规则"));
  if (!view.exists(".pi-lens.json")) violations.push(v("tool-configs", ".pi-lens.json", "缺少 Pi lens 配置"));
  if (!view.exists(".claude/settings.json")) violations.push(v("tool-configs", ".claude/settings.json", "缺少 Claude settings"));

  for (const settingsPath of [".claude/settings.json", ".claude/settings.local.json"]) {
    const text = view.read(settingsPath);
    if (text === null) continue;
    const parsed = tryParseJson(text);
    if (!parsed.ok) violations.push(v("tool-configs", settingsPath, `JSON 解析失败: ${parsed.error.message}`));
  }

  for (const skillPath of view.listFiles(".claude/skills").filter((p) => p.endsWith("/SKILL.md"))) {
    const dirName = skillPath.split("/").at(-2);
    checkFrontmatter(violations, skillPath, view.read(skillPath) ?? "", dirName);
  }
  for (const agentPath of view.listFiles(".claude/agents").filter((p) => p.endsWith(".md"))) {
    const stem = path.posix.basename(agentPath, ".md");
    const text = view.read(agentPath) ?? "";
    checkFrontmatter(violations, agentPath, text, stem, true);
    if (/check|implement/.test(stem)) requireProjectCommands(agentPath, text);
  }
  for (const cmdPath of view.listFiles(".claude/commands").filter((p) => p.endsWith(".md"))) {
    const text = view.read(cmdPath) ?? "";
    if (text.startsWith("---")) checkFrontmatter(violations, cmdPath, text, null);
  }

  const codexAgents = view.listFiles(".codex/agents").filter((p) => p.endsWith(".toml"));
  if (codexAgents.length === 0) {
    violations.push(v("tool-configs", ".codex/agents", "缺少 Codex 子代理配置"));
  }
  for (const tomlPath of codexAgents) {
    const text = view.read(tomlPath) ?? "";
    const stem = path.posix.basename(tomlPath, ".toml");
    for (const key of ["name", "description"]) {
      if (!new RegExp(`^${key}\\s*=\\s*"[^"]+"`, "m").test(text)) {
        violations.push(v("tool-configs", tomlPath, `TOML 缺少 ${key}`));
      }
    }
    if (!/^developer_instructions\s*=\s*"""/m.test(text)) {
      violations.push(v("tool-configs", tomlPath, "TOML 缺少 developer_instructions 三引号块"));
    }
    if ((text.match(/"""/g) ?? []).length % 2 !== 0) {
      violations.push(v("tool-configs", tomlPath, "TOML developer_instructions 三引号未闭合"));
    }
    if (/check|implement/.test(stem)) requireProjectCommands(tomlPath, text);
  }

  for (const agentPath of view.listFiles(".trellis/agents").filter((p) => p.endsWith(".md"))) {
    const stem = path.posix.basename(agentPath, ".md");
    const text = view.read(agentPath) ?? "";
    checkFrontmatter(violations, agentPath, text, stem);
    if (/check|implement/.test(stem)) requireProjectCommands(agentPath, text);
  }

  for (const skillPath of [".claude/skills/trellis-check/SKILL.md", ".claude/skills/trellis-before-dev/SKILL.md"]) {
    const text = view.read(skillPath);
    if (text !== null) requireProjectCommands(skillPath, text);
  }

  for (const pathName of [".trellis/workflow.md", ".claude/hooks/inject-subagent-context.py"]) {
    const text = view.read(pathName);
    if (text !== null) {
      if (!text.includes("npm run check:agent")) {
        violations.push(v("tool-configs", pathName, "工作流/注入提示必须指向 npm run check:agent"));
      }
      if (/project(?:'s)?\s+lint|npm run lint/i.test(text)) {
        violations.push(v("tool-configs", pathName, "仓库没有 lint script；不得要求 Agent 运行不存在的 lint 命令"));
      }
    }
  }

  const piText = view.read(".pi-lens.json");
  if (piText !== null) {
    const parsed = tryParseJson(piText);
    if (!parsed.ok) {
      violations.push(v("tool-configs", ".pi-lens.json", `JSON 解析失败: ${parsed.error.message}`));
    } else {
      const disabled = parsed.value?.lsp?.disabledServers ?? [];
      if (!Array.isArray(disabled) || !disabled.includes("kotlin")) {
        violations.push(v("tool-configs", ".pi-lens.json", "必须禁用本机缺少 classpath 的 kotlin LSP"));
      }
      const ignore = parsed.value?.ignore ?? [];
      for (const pattern of ["android/**", "modules/*/android/**"]) {
        if (!Array.isArray(ignore) || !ignore.includes(pattern)) {
          violations.push(v("tool-configs", ".pi-lens.json", `ignore 缺少 ${pattern}`));
        }
      }
    }
  }

  const opencodeText = view.read("opencode.json");
  if (opencodeText !== null) {
    const parsed = tryParseJson(opencodeText);
    if (!parsed.ok) {
      violations.push(v("tool-configs", "opencode.json", `JSON 解析失败: ${parsed.error.message}`));
    } else {
      const instructions = parsed.value?.instructions ?? [];
      if (!Array.isArray(instructions) || !instructions.includes("AGENTS.md")) {
        violations.push(v("tool-configs", "opencode.json", "instructions 必须包含 AGENTS.md"));
      }
    }
  }

  const cursorText = view.read(".cursor/rules/project.mdc");
  if (cursorText !== null) {
    if (!/alwaysApply:\s*true/.test(frontmatterOf(cursorText)?.block ?? "")) {
      violations.push(v("tool-configs", ".cursor/rules/project.mdc", "frontmatter 必须声明 alwaysApply: true"));
    }
    if (!cursorText.includes("AGENTS.md") || !cursorText.includes("npm run check:agent")) {
      violations.push(v("tool-configs", ".cursor/rules/project.mdc", "规则必须指向 AGENTS.md 与 npm run check:agent，不复制正文"));
    }
  }

  for (const pointer of ["GEMINI.md", ".github/copilot-instructions.md"]) {
    const text = view.read(pointer);
    if (text !== null && !text.includes("AGENTS.md")) {
      violations.push(v("tool-configs", pointer, "指针文件必须引用 AGENTS.md"));
    }
  }
  return violations;
}

export function checkPlaceholders(view, entries) {
  const violations = [];
  const placeholder = /To be filled by the team|\(To be filled\)|TODO:\s*fill/i;
  for (const entry of entries) {
    if (!/\.(md|mdc|toml|yaml)$/.test(entry.path)) continue;
    if (entry.managed !== "project") continue;
    const text = view.read(entry.path) ?? "";
    if (placeholder.test(text)) {
      violations.push(v("no-placeholders", entry.path, "项目自有的 agent 文档仍包含模板占位符", "删除占位文档或填入真实、可验证的约定"));
    }
  }
  return violations;
}

export function checkSkillSections(view) {
  const violations = [];
  for (const skillPath of view.listFiles(".claude/skills").filter((p) => p.endsWith("/SKILL.md"))) {
    const text = view.read(skillPath) ?? "";
    if (text.length < 50) {
      violations.push(v("tool-configs", skillPath, "skill 内容过短，可能是空模板"));
    }
  }
  return violations;
}

// Kept as an explicit export so the ablation harness can prove the guard
// catches a stale set without editing source files.
export { parseSetLiteral };
