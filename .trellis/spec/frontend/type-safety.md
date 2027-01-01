# Type Safety

- TypeScript strict；`npm run typecheck` 是硬门槛。避免 `any`；外部输入/持久化边界必须解析或收窄。
- 持久化与 I/O 边界用 zod：`src/features/backup/schema.ts`、`src/features/reports/analysis-contract.ts`、`src/features/reports/snapshot.ts`、`src/features/transactions/natural-language/`。
- 模型/存储返回值解码失败时降级为 `null` 或抛 `ParseError`（`src/features/llm/chat.ts`），不要把原始 payload 强转成业务类型。
- 类型契约由测试覆盖：`src/features/reports/__tests__/analysis-contract.test.ts`、`src/features/backup/__tests__/schema.test.ts`、`src/features/transactions/natural-language/__tests__/field-contract.test.ts`。
- 用 `import type` 仅取 schema 类型；不要为了类型而把 `db/client` 拉进 UI bundle。
