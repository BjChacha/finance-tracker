# Component Guidelines

- 函数组件 + hooks；样式用 `StyleSheet.create` 与 `useTheme()` 的 token（`src/theme/`），禁止在组件里硬编码颜色/字号魔法数（已有 `src/theme/__tests__/color.test.ts` / `action-contrast.test.ts` 守护主题 token）。
- 文案从 `src/i18n/zh.ts` 或 feature `labels.ts` 取；**界面文案不得出现模型服务商名**（由 `npm run check:agent` 与 `SmartRecognitionCard` 测试检查）。
- 交易标签展示统一走 `src/features/transactions/components/TagChips.tsx`（明细行、搜索结果、详情/编辑表单三处共用）；不要把标签渲染成临时文本。
- 可点击控件需有可访问标签/状态；加载、空态、错误态都有显式 UI。空态文案说明原因，不显示 `undefined`。
- 动效使用 `src/theme/motion.ts` token 与 `ChartStage` 等共享组件；系统“减少动态效果”分支见 `src/lib/__tests__/use-motion-active.test.tsx`。
- 组件测试用 `@testing-library/react-native`；优先断言用户可见文本/角色，不测内部 state 结构。
