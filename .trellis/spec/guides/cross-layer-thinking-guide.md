# Cross-Layer Thinking Guide

边界 bug 比层内 bug 更常见。改跨层功能前，先写清每一层的数据形状与责任。

```text
SQLite (schema/migrations) -> repository (drizzle) -> hooks (react-query) -> components (UI)
                                          \-> backup (export / zod / upgraders)
                                          \-> LLM payload (whitelist) -> LLM response (zod) -> reports
```

## Contracts To Check

- **金额/日期**：存储整数分与 `date`+`dateKey`，UI 才格式化（`src/lib/money.ts`、`src/lib/date.ts`；测试 `src/lib/__tests__/money.test.ts`、`date.test.ts`）。
- **转账口径**：`amount` 不计收支、`fee` 计支出，transactions/stats/budgets 三处 repository 使用同一 CASE；改一处必查其余两处。
- **备份兼容**：`src/features/backup/upgraders.ts` 逐级纯函数升级 + `src/features/backup/schema.ts` zod 校验；`BACKUP_SCHEMA_VERSION` 唯一来源 `src/db/backup-version.ts`（测试 `src/features/backup/__tests__/upgraders.test.ts`）。
- **报告脱敏**：`src/features/reports/snapshot.ts` 只产出聚合字段，`llm-payload.ts` 用白名单显式投影；出网通道绝不含 note/账户/项目/精确日期（测试 `src/features/reports/__tests__/snapshot.test.ts`、`llm-payload.test.ts`）。
- **模型输出**：`analysis-contract.ts` / natural-language 解码器只接受白名单字段与候选 ID，非法值降级而不是信任（测试 `analysis-contract.test.ts`、`field-contract.test.ts`）。
- **queryKey 失效**：写路径只调集中失效函数，不手工拼接前缀（`state-management.md`）。

## Before Merging

- 在对应 `__tests__` 写边界断言（序列化不含秘密、旧版本可升级、坏行降级）。
- 新增字段若影响多处，用 `npm run check:agent` 确认 prose 没有变成第二份规范。
