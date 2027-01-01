# Directory Structure (UI)

```text
app/                               Expo Router 薄壳（参数解析、Screen 装配）
src/features/<feature>/
  components/                      该 feature 的组件
  hooks.ts                         react-query hooks / mutation + invalidate
  repository.ts                    SQLite 读写（唯一数据入口）
  labels.ts                        该功能文案 / systemPrompt
src/components/                    跨 feature 复用 UI（dialog/motion/form/navigation）
src/lib/                           纯函数（money/date/calc/fuzzy/quickKeypad）
src/theme/                         颜色与动效 token
src/i18n/zh.ts                     全局用户可见文案
```

规则：

- 路由页面保持薄：只读路由参数、调用 feature 组件/hook，不写 SQL、不堆业务规则。
- 跨 feature 复用先看 `src/components/` 与 `src/lib/`；文案不要散落在组件里，集中到 `src/i18n/zh.ts` 或 feature `labels.ts`。
- 新增 UI 测试放 `src/features/<feature>/__tests__/`，组件目录本身不放大段逻辑。
