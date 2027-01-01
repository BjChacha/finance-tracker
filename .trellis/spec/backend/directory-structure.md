# Directory Structure (Data Layer)

```text
src/db/
  schema.ts          drizzle 表定义、LLMUsageSource 等类型
  client.ts          expo-sqlite 连接（UI 不得直接 import）
  migrations/        drizzle-kit 生成并随 bundle 分发
  backup-version.ts  BACKUP_SCHEMA_VERSION / BACKUP_FORMAT 唯一来源
src/features/<feature>/
  repository.ts      纯 SQL/drizzle 读写
  hooks.ts           react-query 包装与缓存失效
  components/        仅 feature 内复用的 UI
  labels.ts          该 feature 用户文案 / prompt
src/lib/             纯函数（money/date/calc/fuzzy）
app/                 Expo Router 薄壳、只做参数解析与页面装配
scripts/             build/release/adb/verify/agent-guidance 可执行工具
```

约束：

- `src/features/*/repository.ts` 是唯一访问 `@/db/client` 的数据层（types 除外）。
- UI（`app/*.tsx` 与 `features/*/components`）不得直接 import `db/client` 或 `db/schema`；由 `npm run check:agent` 的 `state-boundaries` 规则检查。
- 跨 feature 的公共 API 优先从 `index.ts` 导入；旧的深路径直引不要求一次性重构，但新代码不要扩散。
- 数据形状的新旧兼容放在 `src/features/backup/upgraders.ts` 与各 feature 的 zod schema，不放进路由层。
