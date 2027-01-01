# Logging Guidelines

- 仅使用 `console.warn` / `console.error`，不引入日志库。前缀统一为方括号 feature 名，如 `[reports]`、`[transactions]`、`[quick-keypad]`、`[payment-capture]`。
- 后台/启动路径的失败必须 `console.warn` 一次后继续，不刷屏（节流交给调度器，如 `auto-generate.ts` 的 6h 退避）。
- 不记录凭据、token 或原文备注；遥测/调试信息由 `android.os.Trace` 或显式诊断页承担。
