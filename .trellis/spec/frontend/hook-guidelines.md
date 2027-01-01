# Hook Guidelines

- 数据读取/写入都在 `src/features/<feature>/hooks.ts`，底层调用同 feature 的 `repository.ts`；组件不直接 query SQLite。
- queryKey 使用稳定前缀（如 `['transactions', filters]`、`['accounts']`、`['stats', ...]`、`['reports']`）；具体清单见 `state-management.md`。
- 影响交易/账户余额/统计/预算的写操作统一调用 `src/features/transactions/invalidate.ts` 的 `invalidateTransactionData()`，不要在组件里逐个失效这些前缀（测试：`src/features/transactions/__tests__/invalidate.test.ts`）。
- 启动/后台 Runner 用 `useEffect` + 清理函数 + `AppState` 监听；带弹窗的 Runner 必须排除快捷方式路由（由 `npm run check:agent` 的 `startup-runner-guard` 检查）。
- hooks 的 loading/error/empty 状态要在返回类型里显式表达；定时器/订阅在卸载时清理，避免启动交接抖动。
