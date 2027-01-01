# Quality Guidelines (Data & Domain Logic)

## Verification

- 每次改动：`npm run typecheck`、`npm test`、`npm run check:agent`。
- 新行为先在 `__tests__` 写负向断言（错误输入、缺省、并发、退避），再改实现；不要只写 happy path。

## Forbidden Shortcuts

- 金额禁止 `parseFloat * 100`；解析必须走 `src/lib/money.ts` 的 `parseMoneyToCents`。
- 交易统计不得在 JS 里做时区换算；按日/月聚合只用 `dateKey`。
- transfer 的计入规则不得在某个 repository 单独改口径（三处同步，见 database-guidelines）。
- 不得在 `src/features/backup/schema.ts` 中加入 `llm_usage`（设备本地账本不进备份）。
- 不得为启动弹窗绕开快捷方式路由守卫（见 `startup-runner-guard`）。

## Required Patterns

- 批量写入 ≤200 行/批（SQLite 绑定变量上限）。
- 多步写操作用 `db.transaction()` 包裹（备份恢复、导入提交、周期补账）。
- 影响备份形状的 schema 变更走完整升级链（迁移 + `BACKUP_SCHEMA_VERSION` + upgrader + zod + fixture 测试）。
