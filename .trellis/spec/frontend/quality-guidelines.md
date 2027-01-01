# Quality Guidelines (UI)

## Verification

- `npm run typecheck`、`npm test`、`npm run check:agent` 全部通过才算改完。
- UI 行为改动必须配 `@testing-library/react-native` 测试；启动时序相关改动还要说明/验证快捷方式路径（`/quick-add-transaction`、`/natural-language-transaction`）。

## Forbidden Patterns

- UI 直接 import `@/db/client` 或 `@/db/schema`（`state-boundaries` 规则）。
- 在 `src/i18n/zh.ts` 或界面卡片中出现模型服务商名（`llm-usage-contract` 规则）。
- 交易标签超过 2 字、把「【智能识别】」写回备注、或绕过 `TagChips` 自绘标签。
- 启动期在快捷方式流程上弹模态框或跑重活（`startup-runner-guard` 规则）。
- 用 `parseFloat` 处理金额；金额一律整数分。

## Code Review Checklist

1. 新文案在 `zh.ts`/`labels.ts` 有键，空态/错误态可读。
2. 交互有 disabled/loading/可访问状态；动画尊重 reduced motion。
3. 新规则若可机器验证，加进 `scripts/agent-guidance/` 或对应 Jest 测试，而不是只加长 `AGENTS.md`。
