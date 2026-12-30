# 记一笔账户选择器 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将「记一笔」中支出/收入「账户」与转账「转出账户」「转入账户」从横向滑动单行胶囊统一替换为「常用 4 项自动换行 + 卡片内就地展开搜索」的内联组件，保留现有动态推荐排序。

**Architecture:** 拆出纯函数模块 `visible-accounts.ts`（前缀截取、选中项顶位替换、搜索过滤）和受控内联组件 `AccountPickerCard.tsx`，由 `TransactionForm.tsx` 统一接入支出/收入账户、转账转出账户、转账转入账户三处，并维护各自独立的展开与搜索状态。

**Tech Stack:** React Native 0.86, Expo 57, TypeScript 6, Jest + `@testing-library/react-native`, `lucide-react-native`, `SingleLineTextInput`

**Spec:** [docs/superpowers/specs/2026-12-30-account-picker-design.md](../specs/2026-12-30-account-picker-design.md)

## Global Constraints

- 默认可见数量固定为 `VISIBLE_ACCOUNT_COUNT = 4`，只有账户总数 `> 4` 且到达对应 `editorStage` 时显示「全部 N 个账户」入口。
- 保留现有动态推荐排序（`orderByScore` / `transferSourceScores` / `transferDestinationScores`），不改成固定顺序。
- 禁止使用居中 Modal、下拉浮层或底部面板；展开态仅在当前卡片内就地展开，且展开时不自动聚焦搜索框。
- 复用 `SingleLineTextInput` 与表单现有 `activeInputRef` / `revealFocusedInput` / `setKeypadVisible(false)` 联动机制，不改动数据库 schema、备份格式、推荐算法、余额展示或新建账户入口。
- 「账户」/「转出账户」选中态用 `colors.primary`，「转入账户」选中态用 `colors.transfer`，选中文字/图标用 `colors.onPrimary`。
- 转入账户列表继续排除 `effectiveAccountId`；修改转出账户且等于当前 `toAccountId` 时清空 `toAccountId`。
- 新增文案放进 `src/i18n/zh.ts` 的 `tx` 下：`accountAll`、`accountSearch`、`accountSearchEmpty`、`accountCollapse`。
- 遵循 `staged-editor` 渐进挂载节奏：收起态只挂载不超过 `VISIBLE_ACCOUNT_COUNT` 个账户。
- 日常验证命令为 `npm run typecheck` 和 `npm test`（不 bump 版本、不发版）。

## Review Focus

1. 搜索词仅包含空白字符（如 `"   "`）时，应视为未过滤并展示全部账户，而不是误显「无匹配账户」。→ Task 1 & Task 2 测试覆盖。
2. 账户总数恰好为 4 时，应完整显示 4 个账户且不渲染「全部 4 个账户」入口；5 个及以上才渲染。→ Task 2 测试覆盖。
3. 展开态搜索或点选当前已选中的账户（或前缀外账户）后，应立即收起卡片、清空搜索词、收起系统键盘，并标记 `accountTouched`，且刚选中的账户仍留在收起态可见区。→ Task 2 & Task 3 测试覆盖。
4. 转账模式下两张卡的展开与搜索互不干扰；把「转出账户」改成当前「转入账户」时清空 `toAccountId`，且转入卡入口数量反映排除转出账户后的数量。→ Task 3 测试覆盖。
5. 切换交易类型或 `sessionKey` 会话回填时，所有账户卡片的展开状态与搜索词必须重置为收起/空串。→ Task 3 测试覆盖。

## File Structure

- Create: `src/features/transactions/visible-accounts.ts` — `VISIBLE_ACCOUNT_COUNT`、`buildVisibleAccounts`、`filterAccountsByQuery` 纯函数。
- Create: `src/features/transactions/components/AccountPickerCard.tsx` — 受控内联账户选择器卡片（默认换行胶囊 + 展开态搜索框与全部换行胶囊）。
- Modify: `src/components/Icon.tsx` — 导入并注册 `ChevronUp`（`'chevron-up'`）。
- Modify: `src/i18n/zh.ts` — 在 `tx` 下新增 4 条账户选择器文案。
- Modify: `src/features/transactions/components/TransactionForm.tsx` — 用 `AccountPickerCard` 替换两处横向 `ScrollView`，管理两张卡的展开/搜索状态与重置，并调整渐进挂载上限与 `allStage`。
- Test: `src/features/transactions/__tests__/visible-accounts.test.ts`
- Test: `src/features/transactions/__tests__/account-picker-card.test.tsx`
- Test: `src/features/transactions/__tests__/transaction-form-accounts.test.tsx`

---

### Task 1: 账户可见前缀/搜索纯函数、文案与向上箭头图标

**Files:**
- Create: `src/features/transactions/visible-accounts.ts`
- Modify: `src/i18n/zh.ts:39-51`
- Modify: `src/components/Icon.tsx:18-21,110-113`
- Test: `src/features/transactions/__tests__/visible-accounts.test.ts`

**Interfaces:**
- Produces:
  - `export const VISIBLE_ACCOUNT_COUNT = 4;`
  - `export function buildVisibleAccounts<T extends { id: string }>(accounts: readonly T[], count: number, selectedId: string | null): T[]`
  - `export function filterAccountsByQuery<T extends { name: string }>(accounts: readonly T[], query: string): T[]`
  - `zh.tx.accountAll(count: number): string` -> `` `全部 ${count} 个账户` ``
  - `zh.tx.accountSearch` -> `"搜索账户"`
  - `zh.tx.accountSearchEmpty` -> `"无匹配账户"`
  - `zh.tx.accountCollapse` -> `"收起"`
  - `Icon` 支持 `name="chevron-up"`

- [ ] **Step 1: 编写失败的单元测试**

创建 `src/features/transactions/__tests__/visible-accounts.test.ts`，覆盖：
- `VISIBLE_ACCOUNT_COUNT` 等于 `4`
- `buildVisibleAccounts`：
  - `selectedId` 为 `null` 时返回前 `count` 项（保持输入推荐顺序）
  - `selectedId` 在前缀内时原样返回前缀，不重排
  - `selectedId` 在前缀外时替换前缀最后一项（不修改原数组）
  - `selectedId` 恰好为前缀最后一项时原样返回
  - `count >= accounts.length` 时完整返回原顺序，不触发替换
  - `count <= 0`（如 `0`、`-2`）时返回 `[]`
  - `selectedId` 不存在于列表中时原样返回前缀
- `filterAccountsByQuery`：
  - 空串与纯空白串（`"   "`）返回全部账户（保持原顺序）
  - 按 `name` 去除首尾空白后做不区分大小写子串匹配（如 `" cmb "` 匹配 `"CMB 信用卡"`、`"工资"` 匹配 `"招商银行储蓄卡（工资卡）"`）
  - 无匹配项时返回 `[]`

- [ ] **Step 2: 运行测试确认失败**

Run: `npx jest src/features/transactions/__tests__/visible-accounts.test.ts`
Expected: FAIL（`../visible-accounts` 模块尚不存在）

- [ ] **Step 3: 实现纯函数、补充文案并注册图标**

- 在 `src/features/transactions/visible-accounts.ts` 实现 `VISIBLE_ACCOUNT_COUNT`、`buildVisibleAccounts`（语义对齐 `src/features/transactions/visible-categories.ts`：取 `slice(0, Math.max(0, count))`，若选中项存在且不在前缀内则 `[...prefix.slice(0, -1), owner]`）与 `filterAccountsByQuery`（`query.trim().toLowerCase()` 为空时返回 `[...accounts]`，否则按 `account.name.toLowerCase().includes(normalized)` 过滤）。
- 在 `src/i18n/zh.ts` 的 `tx` 对象内追加：
  ```ts
  accountAll: (count: number) => `全部 ${count} 个账户`,
  accountSearch: "搜索账户",
  accountSearchEmpty: "无匹配账户",
  accountCollapse: "收起",
  ```
- 在 `src/components/Icon.tsx` 从 `lucide-react-native` 导入 `ChevronUp`，并在图标映射表 `'chevron-down'` 旁加入 `'chevron-up': ChevronUp`。

- [ ] **Step 4: 运行测试并做类型检查**

Run: `npx jest src/features/transactions/__tests__/visible-accounts.test.ts && npm run typecheck`
Expected: PASS（新增用例全部通过，无 TypeScript 报错）

- [ ] **Step 5: 提交**

```bash
git add src/features/transactions/visible-accounts.ts src/features/transactions/__tests__/visible-accounts.test.ts src/i18n/zh.ts src/components/Icon.tsx
git commit -m "feat(tx): add visible account helpers, copy, and chevron-up icon"
```

---

### Task 2: 内联账户选择组件 `AccountPickerCard`

**Files:**
- Create: `src/features/transactions/components/AccountPickerCard.tsx`
- Test: `src/features/transactions/__tests__/account-picker-card.test.tsx`

**Interfaces:**
- Consumes: `buildVisibleAccounts`, `filterAccountsByQuery`（Task 1）, `zh.tx.*`（Task 1）, `Icon` 含 `'chevron-up'`（Task 1）, `SingleLineTextInput`（`@/components/single-line-text-input`）, `resolveIconKey`（`@/components/Icon` 或项目现有引用路径）, `useTheme`（`@/theme`）。
- Produces:
  ```ts
  export type AccountPickerOption = {
    id: string;
    name: string;
    icon: string;
  };

  export type AccountPickerCardProps = {
    label: string;
    accounts: readonly AccountPickerOption[];
    selectedId: string | null;
    visibleCount: number;
    showAllButton: boolean;
    accentColor: string;
    expanded: boolean;
    query: string;
    onExpandedChange: (expanded: boolean) => void;
    onQueryChange: (query: string) => void;
    onSelect: (accountId: string) => void;
    onSearchFocus?: (input: TextInput | null) => void;
    testIDPrefix?: string;
  };

  export function AccountPickerCard(props: AccountPickerCardProps): ReactElement;
  ```

- [ ] **Step 1: 编写失败的组件测试**

创建 `src/features/transactions/__tests__/account-picker-card.test.tsx`（使用轻量受控包装器或 `rerender` 验证状态变化，并 spy `Keyboard.dismiss`），覆盖：
- 收起态只渲染 `buildVisibleAccounts(accounts, visibleCount, selectedId)`；当 `selectedId` 在第 5 项且 `visibleCount = 4` 时，第 5 项顶替第 4 项出现。
- `accounts.length === 4`（`visibleCount = 4`, `showAllButton = true`）时不渲染「全部 4 个账户」按钮；`accounts.length === 6` 时渲染「全部 6 个账户」，`showAllButton = false` 时不渲染。
- 点击「全部 6 个账户」触发 `onExpandedChange(true)`；展开态下渲染 `收起`、占位为 `搜索账户` 的输入框、以及全部 6 个账户，且输入框未设 `autoFocus`。
- 展开态输入 `"   "` 时仍展示全部 6 个账户；输入不存在的关键字时显示「无匹配账户」；输入关键字后显示清空按钮（`accessibilityLabel="清空搜索"`），点击清空按钮调用 `onQueryChange("")`。
- 展开态聚焦搜索框触发 `onSearchFocus`（传入 `TextInput` 实例或 `null`）；点击「收起」调用 `onQueryChange("")`、`onExpandedChange(false)` 与 `Keyboard.dismiss()`。
- 展开态点击任意账户（含当前已选中账户）调用 `onSelect(id)`、`onQueryChange("")`、`onExpandedChange(false)` 与 `Keyboard.dismiss()`。
- 选中胶囊应用传入的 `accentColor` 作为背景与边框色，`accessibilityRole="radio"`、`accessibilityLabel={account.name}`、`accessibilityState={{ checked: selected }}`。
- 长名称胶囊样式含 `maxWidth: "100%"`，文字设 `numberOfLines={1}`。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx jest src/features/transactions/__tests__/account-picker-card.test.tsx`
Expected: FAIL（`AccountPickerCard` 尚不存在）

- [ ] **Step 3: 实现 `AccountPickerCard.tsx`**

实现要点（遵循 `TransactionForm` 现有视觉 token 与 `visible-categories` 规则）：
- 外层为 `card`（`backgroundColor: colors.card`, `borderRadius: 12`, `padding: 12`, `marginBottom: 12`）。
- 顶部标题行 `flexDirection: "row"`, `alignItems: "center"`, `justifyContent: "space-between"`, `marginBottom: 8`；右侧仅在 `expanded` 时显示「收起」按钮（`accessibilityRole="button"`, `accessibilityLabel={zh.tx.accountCollapse}`, `hitSlop={8}`，文字 + `chevron-up` 14px 图标）。
- 展开态渲染搜索框（`SingleLineTextInput`，`placeholder={zh.tx.accountSearch}`，`autoFocus={false}`，`returnKeyType="search"`，`onFocus={() => onSearchFocus?.(searchInputRef.current)}`），左侧 `search` 16px 图标，右侧 `query.length > 0` 时渲染清空按钮（`accessibilityRole="button"`, `accessibilityLabel={zh.txList.clearSearch}`，点击调 `onQueryChange("")`）。
- 胶囊网格用 `View`（`flexDirection: "row"`, `flexWrap: "wrap"`, `gap: 8`），严禁横向 `ScrollView`；展开态使用 `filterAccountsByQuery(accounts, query)`，收起态使用 `buildVisibleAccounts(accounts, visibleCount, selectedId)`；展开态过滤结果为空时渲染 `zh.tx.accountSearchEmpty`。
- 胶囊 `Pressable` 设 `minHeight: 44`, `maxWidth: "100%"`, `borderRadius: 16`, `borderWidth: 1`, `borderColor: colors.border`；选中时 `backgroundColor: accentColor`, `borderColor: accentColor`；图标 `size={14}` 与文字 `fontSize: 13`, `flexShrink: 1`, `numberOfLines={1}`, `ellipsizeMode="tail"`，前景色选中时用 `colors.onPrimary`、未选中用 `colors.text`。
- 选中点击处理器：调用 `onSelect(account.id)`；若当前 `expanded` 则依次 `onQueryChange("")`、`onExpandedChange(false)`、`Keyboard.dismiss()`。
- 底部 `allBtn` 仅在 `!expanded && showAllButton && accounts.length > visibleCount` 时渲染（`minHeight: 48`, `borderTopWidth: StyleSheet.hairlineWidth`, `borderColor: colors.border`, `search` + `zh.tx.accountAll(accounts.length)` + `chevron-right`），点击调 `onExpandedChange(true)`。
- `testIDPrefix` 存在时附着 `${testIDPrefix}-all`、`${testIDPrefix}-collapse`、`${testIDPrefix}-search`、`${testIDPrefix}-clear-search`、`${testIDPrefix}-chip-${id}` 以便测试精确定位。

- [ ] **Step 4: 运行测试并做类型检查**

Run: `npx jest src/features/transactions/__tests__/account-picker-card.test.tsx && npm run typecheck`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/features/transactions/components/AccountPickerCard.tsx src/features/transactions/__tests__/account-picker-card.test.tsx
git commit -m "feat(tx): add inline AccountPickerCard component"
```

---

### Task 3: 接线 `TransactionForm.tsx` 并完成全量验证

**Files:**
- Modify: `src/features/transactions/components/TransactionForm.tsx`（state/reset、stage 上限、focus 回调、1474-1587 账户卡片替换）
- Test: `src/features/transactions/__tests__/transaction-form-accounts.test.tsx`

**Interfaces:**
- Consumes: `VISIBLE_ACCOUNT_COUNT`（Task 1）, `AccountPickerCard`（Task 2）。
- Produces: `TransactionForm` 对支出/收入「账户」与转账「转出账户」「转入账户」统一渲染 `AccountPickerCard`，保留原有推荐排序、选中规则、转账互斥与 `staged-editor` 渐进挂载行为。

- [ ] **Step 1: 编写失败的表单集成测试**

创建 `src/features/transactions/__tests__/transaction-form-accounts.test.tsx`（参考 `transaction-form-save.test.tsx` 的 mock 集合，mock `useAccountBalances` 返回 6 个含长名称账户）：
- **支出模式**：
  - 默认只显示前 4 个账户胶囊与「全部 6 个账户」，不存在横向滚动容器包裹账户胶囊；
  - 点击「全部 6 个账户」展开搜索框与全部 6 个账户，输入第 6 个账户的关键词筛选并点击选中；
  - 选中后自动收起并清空搜索框，且第 6 个账户出现在收起态的 4 个可见胶囊中；
  - 保存时提交的 `accountId` 为该第 6 个账户。
- **转账模式**：
  - 「转出账户」显示「全部 6 个账户」；已选定转出账户后，「转入账户」排除该账户且显示「全部 5 个账户」；
  - 展开「转出账户」并输入搜索词不影响「转入账户」的收起状态；
  - 将「转出账户」切换为当前选中的「转入账户」时，`toAccountId` 被清空（提交前提示或禁用保存 / 重新选转入账户后保存成功）；
  - 选中颜色区分：转出使用 `colors.primary`、转入使用 `colors.transfer`。
- **状态重置**：
  - 展开「转出账户」并输入搜索词后切换到「收入」再切回，账户卡片处于收起态且搜索框已清空；
  - 展开账户卡片并输入搜索词后变更 `sessionKey`，账户卡片重置为收起态且搜索词清空。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx jest src/features/transactions/__tests__/transaction-form-accounts.test.tsx`
Expected: FAIL（`TransactionForm` 尚未渲染 `AccountPickerCard` / 不存在「全部 6 个账户」）

- [ ] **Step 3: 改造 `TransactionForm.tsx`**

- 导入 `VISIBLE_ACCOUNT_COUNT` 与 `AccountPickerCard`。
- 新增 4 个 state（默认 `false` / `""`）：
  - `sourceAccountExpanded`, `sourceAccountQuery`
  - `destAccountExpanded`, `destAccountQuery`
- 新增辅助 `resetAccountPickers()`（或直接 4 行 setter），在 `applyTypeSwitch` 与 `useLayoutEffect([initialValues, sessionKey])` 中调用，重置展开态与搜索词。
- 新增回调：
  ```ts
  const handleInlineInputFocus = useCallback(
    (input: TextInput | null) => {
      setKeypadVisible(false);
      activeInputRef.current = input;
      revealFocusedInput();
    },
    [revealFocusedInput],
  );
  ```
- 调整渐进挂载计数与 `allStage`（收起态上限 `VISIBLE_ACCOUNT_COUNT`）：
  ```ts
  const mountedAccountCount =
    type === "transfer"
      ? Math.min(orderedAccounts.length, VISIBLE_ACCOUNT_COUNT, Math.max(0, editorStage - 4) * 2)
      : editorStage < 9
        ? 0
        : Math.min(orderedAccounts.length, VISIBLE_ACCOUNT_COUNT, (editorStage - 8) * 2);
  const mountedDestinationAccountCount =
    editorStage < 8
      ? 0
      : Math.min(orderedDestinationAccounts.length, VISIBLE_ACCOUNT_COUNT, (editorStage - 7) * 2);
  const accountAllStage = type === "transfer" ? 6 : 10;
  const destinationAccountAllStage = 9;
  ```
- 用 `AccountPickerCard` 替换原 1474-1529（`账户`/`转出账户`）：
  - 外层保留 `{mountedAccountCount > 0 && (<Animated.View entering={blockEntering}>...</Animated.View>)}`
  - `label={type === "transfer" ? zh.tx.fromAccount : zh.tx.account}`
  - `accounts={orderedAccounts}`、`selectedId={effectiveAccountId}`、`visibleCount={mountedAccountCount}`、`showAllButton={editorStage >= accountAllStage}`、`accentColor={colors.primary}`
  - `expanded={sourceAccountExpanded}`、`query={sourceAccountQuery}`、`onExpandedChange={setSourceAccountExpanded}`、`onQueryChange={setSourceAccountQuery}`
  - `onSelect={(id) => { setAccountTouched(true); setAccountId(id); if (toAccountId === id) setToAccountId(null); }}`
  - `onSearchFocus={handleInlineInputFocus}`、`testIDPrefix="source-account"`
- 用 `AccountPickerCard` 替换原 1534-1587（`转入账户`）：
  - 保留外层 `{mountedDestinationAccountCount > 0 && type === "transfer" && ...}` 与紧随其后的手续费卡片（`editorStage >= 11`）
  - `label={zh.tx.toAccount}`、`accounts={orderedDestinationAccounts}`、`selectedId={toAccountId}`、`visibleCount={mountedDestinationAccountCount}`、`showAllButton={editorStage >= destinationAccountAllStage}`、`accentColor={colors.transfer}`
  - `expanded={destAccountExpanded}`、`query={destAccountQuery}`、`onExpandedChange={setDestAccountExpanded}`、`onQueryChange={setDestAccountQuery}`
  - `onSelect={(id) => { setAccountTouched(true); setToAccountId(id); }}`
  - `onSearchFocus={handleInlineInputFocus}`、`testIDPrefix="destination-account"`
- 保留 `styles.chipRow` 与 `styles.chip`（「项目」卡片仍在使用）。

- [ ] **Step 4: 运行全量验证**

Run: `npm run typecheck && npm test`
Expected: PASS（`tsc --noEmit` 零错误，所有 Jest 测试套件通过）

- [ ] **Step 5: 提交**

```bash
git add src/features/transactions/components/TransactionForm.tsx src/features/transactions/__tests__/transaction-form-accounts.test.tsx
git commit -m "feat(tx): replace horizontal account chips with inline AccountPickerCard"
```
