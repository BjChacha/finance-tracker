# Frontend Development Guidelines

Expo SDK 57 + Expo Router + React Native + react-query + zustand。

## Active Guides

| Guide | What it covers | Enforced by |
| --- | --- | --- |
| [Directory Structure](./directory-structure.md) | routes → features → components → hooks → repository | `npm run check:agent` |
| [Component Guidelines](./component-guidelines.md) | theme tokens, zh copy, shared chips, a11y | `src/features/transactions/__tests__/transaction-form-save.test.tsx` 等 component RTL tests |
| [Hook Guidelines](./hook-guidelines.md) | react-query keys + centralized invalidation | `src/features/transactions/__tests__/invalidate.test.ts` |
| [State Management](./state-management.md) | react-query vs zustand, no UI→DB imports | `npm run check:agent` (`state-boundaries`) |
| [Type Safety](./type-safety.md) | strict TS, zod at I/O boundaries | `npm run typecheck`, schema tests |
| [Quality Guidelines](./quality-guidelines.md) | verification + forbidden UI patterns | `npm run check:agent`, `npm test` |

共享思考清单见 [guides/index.md](../guides/index.md)。写 UI 前先查是否已有共享组件/主题 token，不要把规则复制成第二份文档。
