# Finance Tracker agent policy

Codex/OpenCode/Pi/Claude/Cursor 共享政策入口；`CLAUDE.md` 仅 `@AGENTS.md`，各工具配置为薄指针。审计/规则矩阵/消融见 `docs/agent-guidance-report.md`。

## 默认验证

- `npm run typecheck` + `npm test` + `npm run check:agent`。
- `npm run check:agent` 校验引用/工具配置/已下沉契约（备份、标签、启动弹窗、LLM、报告、更新、构建、发布、e2e）；可验证规则进代码与测试，本文件只留指针。
- Expo SDK 57 写代码前读 <https://docs.expo.dev/versions/v57.0.0/>（`package.json` 主版本由 lint 同步）。

## 构建 APK

- `EXPO_PUBLIC_DEEPSEEK_API_KEY=... npm run build:apk` → `build/release/finance-tracker-<version>.apk`；真机 `adb install -r -d` 覆盖（同 debug keystore）。
- key 经 `EXPO_PUBLIC_DEEPSEEK_API_KEY` 内联进 JS bundle，读取点 `src/features/transactions/natural-language/deepseek.ts`。缺 key 不崩溃：提示「识别服务未配置」，仍可手记；跳过校验 `ALLOW_MISSING_DEEPSEEK_KEY=1`。key 可被反编译，分发前改服务端代理。
- 脚本先校验 env、删旧 bundle 强制 Metro 重跑、再断言产物含 key（Gradle 不把 env 当 input）。`.env*` 不入库。守护：`src/__tests__/build-release-guard.test.mjs`。

## 发布（仅用户显式触发）

- **AI 不得自动执行 `npm run release`，也不得在发布外改 `app.json` / `package.json` 版本号或 versionCode**；仅用户明确说「发版 / release / 发布新版本」才走 `scripts/release.mjs`。
- `GH_TOKEN` 需 repo 权限；凭据存 `~/.finance-tracker/credentials.json`（env 优先，见 `scripts/credentials.mjs`）。工作区须干净，发布 commit 只含版本号；构建失败不碰 git；`--prerelease` 不进 `/releases/latest`。
- 守护：`src/features/update/__tests__/release-lib.test.mjs`、`build-release-guard` 测试；自更新在 `src/features/update/`（启动查 `releases/latest`，6h 缓存，失败不打扰）。

## 侧载与 GitHub 403（真机环境知识）

- HyperOS 安装器连拦两道，`installApk` 的 Intent 不报错但应用内无弹窗：①「未查询到此应用的 ICP 备案信息」页「退出」是蓝色主按钮，点「继续安装」；②「安全提醒」页先勾「已了解此应用未经安全检测」，「继续更新」才可点。`app/update.tsx` 常驻引导；缓存命中 `findCachedApk`（需字节数与 release 一致）跳过重下 58MB。
- 本机按应用分流把 app UID 流量导入 tun0，api.github.com 对数据中心 IP 回 403；`adb shell` 的 curl（uid 2000）不走隧道故 200——**别用 shell 能通否定用户报障**。排查 `ip rule show | grep <appuid>`、`ip route get <ip>`。`checker.ts` 保留 REST → release 页 302 回退（`src/features/update/__tests__/checker.test.ts`）；adb 装得上也不能否定应用内更新失败。

## 已下沉到代码/测试的约束（改约定同步改测试）

- 备份迁移：版本唯一来源 `src/db/backup-version.ts`；影响备份形状需 migration + `BACKUP_SCHEMA_VERSION`+1 + `upgraders.ts` + `backup/schema.ts` + fixture 测试；`llm_usage` 不进备份。测试 `src/features/backup/__tests__/`。
- 标签：`transactions.tags` JSON 数组，单项 ≤2 字；写走 `sanitizeTags()`，识别用 `SMART_TAG`，展示统一 `TagChips`（明细/搜索/表单）；NL 不把「【智能识别】」写备注；存量迁移只问一次且仅常规页签（`ASKABLE_ROUTES`），快捷方式绝不弹窗。测试 `src/features/transactions/__tests__/`。
- 启动 Runner：启动期弹窗/重活必须避开 `/quick-add-transaction`、`/natural-language-transaction`；`check:agent` 扫描全部 `*Runner.tsx`。
- LLM 花费：`recordLLMUsage(source, ...)` 必填 `LLMUsageSource`（`src/db/schema.ts`）；`smartRecognitionSummary()` 只算 `nl`，报告花费单列；`SmartRecognitionCard` 不出现服务商名，占比 <10% 保留一位小数（`formatSharePercent`）。测试 `src/features/llm-usage/__tests__/`。
- 消费报告：`ReportsRunner` 启动 12s/回前台触发 `runAutoReportsIfNeeded()`；只跑最近一个已结束月/季/年，无交易或同契约版本跳过，失败退避 6h，同日最多成功一次，并发互斥；查看只读存档，「重新生成」显式计费。契约 `src/features/reports/analysis-contract.ts`，prompt `labels.ts` 的 `systemPrompt`，渲染 `components/report-detail.tsx`。测试 `src/features/reports/__tests__/`。
- 状态边界：UI（`app/*.tsx`、`features/*/components`）不直接 import `@/db/client` / `@/db/schema`（仅 `app/_layout.tsx` 迁移门与 `import type` 例外）；zustand 只放 UI 态。
- 金额/日期：金额整数分（`parseMoneyToCents` / `formatCents`）；日期 `date` + `dateKey`；transfer 的 amount 不计收支、fee 计支出（三处 repository 同步）。测试 `src/lib/__tests__/`。

## 真机调试（adb / 动画 / 性能）

- adb 不在 PATH：用 `node scripts/adb.mjs <args>`（`--path` 打印解析结果，`ADB` 优先，再查 `ANDROID_HOME` / `ANDROID_SDK_ROOT` / 默认 SDK）。serial 用 `node scripts/adb.mjs devices` 查。
- 截图必须 `adb exec-out screencap -p > file.png`（不要 shell 重定向，CRLF 损 PNG）；MSYS 设备路径先 `export MSYS_NO_PATHCONV=1`；长命令写 `.sh`；临时改系统设置用 trap 恢复。
- `screenrecord` 变帧率：静帧不编码、切 Activity 丢帧；逐帧用 screencap 连拍或放慢动画；流程：后台录→monkey tap→pull mp4→`ffmpeg -i in.mp4 -vsync 0 f_%04d.png`。分析脚本 `scripts/verify/shot.py`、`scripts/verify/donut_check.py`。
- HyperOS 未开 USB 调试(安全设置)时 `input tap/swipe`、`sendevent` 被拦；用 monkey 脚本 `DispatchPointer(...)`（恰好 12 参，action 0/1/2，`UserWait(ms)` 延时），助手 `scripts/verify/mtap.py`、`scripts/verify/mswipe.py`；坐标用 uiautomator dump + pull。
- 性能先 trace 定位，禁止推测：`adb shell perfetto -o /data/misc/perfetto-traces/trace.pb -t <秒> sched freq idle am wm view gfx`，轻量 `atrace -t <秒> -b 32768 view sched am wm gfx`；优先复用 `android.os.Trace` 埋点（如 `QuickAdd/ConfirmToFirstVisible`）；用 ui.perfetto.dev 分析。放慢系统动画改 global `window_animation_scale` / `transition_animation_scale` / `animator_duration_scale`，调完恢复 `1.0`；reanimated/worklet 不受缩放影响。
- `.pi-lens.json` 禁用本机缺 classpath 的 kotlin LSP 并忽略 native 目录（否则 `.kt` 报假 `Unresolved reference`）。Kotlin 以 `cd android && ./gradlew :quick-keypad:compileReleaseKotlin` 或 `npm run build:apk` 校验。

## UI/UX 设计规范

改任何界面（颜色/字体/间距/圆角/动效/交互）前先读 `DESIGN.md`：默认石墨·雾蓝（可选板岩·灰绿/石墨·银白/墨蓝·黄铜）与设计令牌、评审基准。令牌在 `src/theme/themes.ts`、`src/theme/tokens.ts`、`src/theme/motion.ts`。
