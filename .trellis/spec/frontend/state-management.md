# State Management

本项目状态分层：`@tanstack/react-query`（SQLite 读缓存）+ `zustand`（轻量 UI 态）。SQLite 视作“本地服务端”。

```text
UI (app/ 路由薄壳 + src/features/*/components)
  -> hooks (src/features/*/hooks.ts, react-query)
  -> repository (src/features/*/repository.ts, drizzle)
  -> src/db/client.ts
```

## Hard Boundary (lint enforced)

- UI 不得直接 import `@/db/client` 或 `@/db/schema`；例外：`app/_layout.tsx`（迁移门）与 `import type` 取类型。由 `npm run check:agent` 的 `state-boundaries` 规则检查。
- `src/db/account-types.ts` 等纯常量表不算数据连接，可在 UI 中使用。
- 跨 feature 公共入口优先用各 feature 的 `index.ts`；现有代码仍有直引 `repository`/`charts` 的历史路径，不做一次性迁移，但新代码不要扩散新的直引。

## queryKey Conventions

- `['transactions', filters]`、`['transaction', id]`、`['transactions-summary', monthKey]`
- `['accounts']`、`['account-balances']`、`['categories', type]`
- `['stats', <sub>, params]`、`['budgets']`、`['budget-status', monthKey]`
- `['reports']`、`['reports', 'goals']`、`['smart-recognition']`、`['backup']`

影响交易/余额/统计/预算的写操作统一调用 `src/features/transactions/invalidate.ts` 的 `invalidateTransactionData()`（测试 `src/features/transactions/__tests__/invalidate.test.ts`）；feature 私有 key 可在各自 hooks 局部失效。

## zustand Boundary

只放 UI 态（筛选条件、表单草稿、设置项、布局偏好）；业务数据一律走 react-query + repository，不复制进 store。
