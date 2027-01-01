# Backend Development Guidelines

本应用没有独立服务端。这里的“backend”指 Expo 内的数据层：`src/db/` + `src/features/*/repository.ts`。

## Active Guides

| Guide | What it covers | Enforced by |
| --- | --- | --- |
| [Database Guidelines](./database-guidelines.md) | int cents, dateKey, transfer accounting, schema evolution | `src/features/backup/__tests__/`, `src/lib/__tests__/money.test.ts`, `npm run check:agent` |
| [Directory Structure](./directory-structure.md) | database/feature/repository layout | `scripts/agent-guidance/check.mjs` |
| [Error Handling](./error-handling.md) | zod I/O boundaries, degrade-on-corrupt, background failures | `src/features/backup/__tests__/schema.test.ts`, runner tests |
| [Logging Guidelines](./logging-guidelines.md) | `[feature]` bracketed `console.warn` on background failures | `npm run check:agent` greps conventions |
| [Quality Guidelines](./quality-guidelines.md) | verification commands and forbidden shortcuts | `npm run typecheck`, `npm test`, `npm run check:agent` |

共享的跨层思考清单见 [guides/index.md](../guides/index.md)。不要在此复制会随代码漂移的长文；规则由测试和 `npm run check:agent` 强制。
