# Thinking Guides

两份本地化清单，用来在写代码前问对问题；每条都能落到仓库里的真实文件/测试。

| Guide | When to use |
| --- | --- |
| [Code Reuse Thinking Guide](./code-reuse-thinking-guide.md) | 要新增工具/常量/组件或改共享行为之前 |
| [Cross-Layer Thinking Guide](./cross-layer-thinking-guide.md) | 改动跨 DB / repository / hook / UI，或改备份/模型边界 |

验证入口始终是 `npm run typecheck` + `npm test` + `npm run check:agent`。
