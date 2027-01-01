# Code Reuse Thinking Guide

## Search First

新增函数/常量前先搜现有实现，优先复用或扩展：

| Need | Reuse from |
| --- | --- |
| 金额分解析/格式化 | `src/lib/money.ts` (`parseMoneyToCents`, `formatCents`) |
| 本地日期键 | `src/lib/date.ts` (`toDateKey`) |
| 交易标签规则 | `src/features/transactions/tags.ts` (`MAX_TAG_CHARS`, `sanitizeTags`, `SMART_TAG`) |
| 交易写后缓存失效 | `src/features/transactions/invalidate.ts` (`invalidateTransactionData`) |
| 标签展示 | `src/features/transactions/components/TagChips.tsx` |
| 对话框/Toast | `src/components/dialog` (`showDialog`, `showToast`) |
| 动效时长/曲线 | `src/theme/motion.ts` |

## Duplication Red Flags

- 同一常量出现两处（例如标签长度、备份版本）：改成单一定义并加测试/`check:agent` 守卫。
- 相似组件复制 80%（例如标签 chips、金额键盘）：抽到共享组件，保留原 props 兼容。
- 同一 SQL 口径在多处出现（transfer 的 fee 计入支出）：三处 repository 必须同步，见 `database-guidelines.md`。
- 复制的校验函数：移到 `src/lib/` 或 feature 共享模块，并补单测。

## Verification

- 新增共享 helper 必须有直接单测（如 `src/lib/__tests__/money.test.ts`、`src/features/transactions/__tests__/tags.test.ts`）。
- 若把重复规则收敛成 lint/测试，把规则登记进 `scripts/agent-guidance/rules.mjs`，不要只写在文档里。
