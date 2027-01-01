# Error Handling

## I/O Boundaries Use zod

- 备份恢复：`src/features/backup/schema.ts` 的 zod 行 schema 在插入前校验；未知键被剥离，坏行不落库。
- 模型输出：`src/features/reports/analysis-contract.ts`、`src/features/transactions/natural-language/` 用 zod / 显式解码器，把缺失字段降级为 null 或报 `ParseError`（`src/features/llm/chat.ts`）。
- 损坏的存档/缓存：安全解析失败时 `console.warn` 并返回 `null` / 跳过该行，绝不让一行脏数据阻塞页面（见 `getReport()`、`listReports()`）。

## Background Work Never Crashes Startup

- 启动 Runner（`*Runner.tsx`）在 `.catch()` 里 `console.warn`，不弹未捕获错误框。
- 自动报告失败（缺 key/断网）进入 6h 退避；自动迁移/更新失败保持静默或只在显式页面显示原因。

## User-Facing Errors

- 错误文案统一从 `src/i18n/zh.ts` 或 feature `labels.ts` 取；组件不拼接原始异常文本（诊断页展示原因时除外，如 `app/update.tsx`）。
- 测试要求：失败路径必须有断言；例如 `src/features/reports/__tests__/auto-generate.test.ts` 验证退避与单飞，`src/features/update/__tests__/checker.test.ts` 验证双路径都失败时才报错。
