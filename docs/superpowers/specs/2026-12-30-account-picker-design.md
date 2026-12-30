# 记一笔账户选择器优化设计

## 意图与背景

「记一笔」（`src/features/transactions/components/TransactionForm.tsx`）目前将所有账户排成单行横向 `ScrollView` 胶囊列表，转账的「转出账户」「转入账户」使用相同实现。账户较多或名称较长时存在两个问题：

1. **容易滑过**：横向滑动惯性大，快速操作容易滑过目标账户或停在相邻项上。
2. **查找效率低**：账户名从左到右横排，长名称占宽大，靠后账户滑动距离长、耗时。

目标是在不中断当前界面语言的前提下，统一优化支出/收入「账户」与转账「转出账户」「转入账户」的选择方式。

## 目标、非目标与反目标

- **目标**
  - 消除账户选择的横向滑动。
  - 统一支出/收入「账户」和转账「转出账户」「转入账户」的视觉与交互组件。
  - 在账户多、名称长时仍能快速定位并选中目标账户。
- **非目标**
  - 不改动账户数据库 schema、备份格式、推荐算法（`useAccountSuggestion` / `orderByScore` / `transferSourceScores` / `transferDestinationScores`）。
  - 不在选择器内提供「新建账户」入口。
  - 不在本次改动中显示账户余额。
  - 不改动「分类」「项目」等其他选择器的交互。
- **反目标**
  - 不使用居中 Modal、下拉浮层或遮挡下半屏的底部面板打断表单心流。
  - 切换交易类型或编辑历史交易时，不允许出现「当前已选中账户被隐藏且看不见」的状态。

## 约束

- **分阶段挂载（`editorStage`）**：收起态遵循现有 `staged-editor` 渐进挂载节奏，只挂载前缀账户，不拖慢桌面快捷方式交接。
- **键盘联动**：卡片内搜索框复用 `SingleLineTextInput` 与表单现有的 `activeInputRef` / `revealFocusedInput` / `setKeypadVisible(false)` 机制，避免被系统键盘遮挡，并与自定义金额键盘互斥。
- **视觉与主题语义**：复用 `TransactionForm` 现有卡片、换行胶囊、`allBtn` 与主题 token；「账户」/「转出账户」选中态用 `colors.primary`，「转入账户」选中态用 `colors.transfer`，选中文字/图标用 `colors.onPrimary`。
- **转账联动规则**：转入账户列表继续排除当前选中的 `effectiveAccountId`；修改转出账户且等于当前转入账户时清空 `toAccountId`。

## 方案对比

| 方案 | 描述 | 取舍 | 结论 |
|---|---|---|---|
| **A：常用胶囊换行 + 卡片内就地展开搜索** | 默认露出前 4 个账户（换行排列），选中项不在前 4 个时顶替末位；超出 4 个时底部出现「全部 N 个账户 >」，点击就在当前卡片内展开搜索框与全部换行胶囊。 | 与现有「分类」卡片语言一致、零弹窗、零学习成本，展开 11 个账户时「日期/时间」仍在首屏；需维护卡片内展开与搜索状态。 | **已选**：最符合不中断界面语言的要求，兼顾高频点选和长列表搜索。 |
| **B：卡片内搜索 + 纵向列表（带余额）** | 卡片内直接展示搜索框与单列清单，每行含图标、完整账户名、余额和勾选。 | 便于区分相似银行卡，但纵向高度膨胀明显，11 行会把「日期/时间」和「备注」挤出首屏。 | 未选 |
| **C：单行触发条 + 贴底面板** | 平时只占一行，点击后弹出贴底面板搜索选择。 | 收起态最紧凑，但仍会弹出遮挡半屏的面板，偏离内联小组件方向。 | 未选 |

## 设计细节（已确认）

### 1. 默认收起态

- **动态推荐排序**：保留现有 `orderByScore` 排序结果（支出/收入按 `accountScores`，转账转出按 `transferSourceScores`，转入按 `transferDestinationScores`），不改成固定顺序。
- **默认可见数**：`VISIBLE_ACCOUNT_COUNT = 4`。
- **选中项永远可见**：新增纯函数（与 `src/features/transactions/visible-categories.ts` 语义一致）：取有序列表前 `count` 项作为前缀；若 `selectedId` 存在且不在前缀内，用该账户替换前缀末位，保证当前选中项始终可见。`count <= 0` 返回空数组；`selectedId` 未命中列表时原样返回前缀。
- **自动换行**：改用 `flexDirection: "row"`、`flexWrap: "wrap"`、`gap: 8` 的胶囊网格（不再使用横向 `ScrollView`）。
- **超长名称保护**：胶囊设 `maxWidth: "100%"`，文字 `numberOfLines={1}`、`ellipsizeMode="tail"`、`flexShrink: 1`，正常长度完整显示，极端超长名称不撑破卡片。
- **「全部」入口**：仅当账户总数 `> VISIBLE_ACCOUNT_COUNT`（且渐进挂载已到达显示该入口的阶段）时显示底部 `allBtn`，文案为「全部 N 个账户」（`zh.tx.accountAll(count)`），带搜索与右箭头图标；账户数 `<= 4` 时直接全列，不渲染该按钮。

### 2. 展开态（卡片内就地展开）

- 点击「全部 N 个账户」后，在同一张卡片内切换为展开态：
  - 卡片标题行右侧出现「收起」按钮（带向上箭头图标）。
  - 标题行下方出现搜索框（占位「搜索账户」），内容非空时显示清空按钮。
  - 下方仍为自动换行胶囊网格，显示按推荐顺序过滤后的全部账户。
- **搜索匹配**：对 `account.name` 做去除首尾空白后的不区分大小写子串匹配；查询为空时展示全部账户；无匹配时展示「无匹配账户」空态提示。
- **不自动抢焦点**：展开时不强制自动弹出系统键盘，方便账户只有 6–12 个时直接扫一眼点选；点搜索框再弹键盘。
- **收起与重置**
  - 点击任意账户胶囊：选中该账户（`setAccountTouched(true)`）、收起卡片、清空搜索词、收起键盘（若聚焦）；由于选中项顶替末位规则，刚选中的账户会立刻留在收起态里可见。
  - 点击「收起」：收起卡片、清空搜索词、收起键盘。
  - 切换交易类型（支出 / 收入 / 转账）：收起所有账户卡片并清空搜索词。

### 3. 统一组件与转账双卡

- 抽取独立组件（如 `src/features/transactions/components/AccountPickerCard.tsx`），支出/收入「账户」、转账「转出账户」、转账「转入账户」三处共用。
- 转账模式下两张卡片各自维护展开/收起与搜索词状态，互不干扰。
- 传入 `accentColor`（`colors.primary` / `colors.transfer`）保持现有配色区分。

### 4. 文案与无障碍

- 新增文案统一放入 `src/i18n/zh.ts` 的 `tx` 下：
  - `accountAll: (count: number) => \`全部 ${count} 个账户\``
  - `accountSearch: "搜索账户"`
  - `accountSearchEmpty: "无匹配账户"`
  - `accountCollapse: "收起"`
- 胶囊使用 `accessibilityRole="radio"`、`accessibilityLabel={account.name}`、`accessibilityState={{ checked: selected }}`；展开/收起/清空按钮使用 `accessibilityRole="button"` 与明确标签。

## 留给实现阶段决定的细节

- 纯函数 `buildVisibleAccounts` 与 `filterAccountsByQuery` 的文件归属与命名（可放 `src/features/transactions/visible-accounts.ts`，参照 `visible-categories.ts`）。
- 展开/收起是否附加轻量的透明度/布局过渡（需遵守 `useReducedMotion` 与现有 `motion` token，且不能干扰 `TransactionForm` 的类型切换动画）。
- 渐进挂载 `accountAllStage` / `destinationAccountAllStage` 的精确 stage 数值与现有 `staged-editor` 阶段对齐方式。
- 补充针对纯函数、`AccountPickerCard` 交互以及 `TransactionForm` 现有测试的回归校验。
