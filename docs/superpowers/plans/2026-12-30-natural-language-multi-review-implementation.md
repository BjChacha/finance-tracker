# 一句话记账多笔识别、审批清单与默认推荐升级 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 一句话记账一次识别多笔并进入同屏展开审批清单、展开即完整 `TransactionForm`、底部统一批量保存；账户按语义从全部未归档账户中匹配；手动「记一笔」只填金额时预测 支出/收入/转账 + 分类 + 账户。

**Architecture:** 纯函数先行：`suggestions/model.ts` 升级为「历史身份组投票」（类型+分类+账户联合、时段/工作日/币种软权重、常用度先验、最近常用兜底），`natural-language/field-contract.ts` 解析 `{"transactions":[...]}` 且每条带原文 `quote`，`review-items.ts` 把每条的校验结果 + 规则/统计推荐折叠成可编辑草稿。UI 层：`ReviewScreen` 渲染同屏折叠卡片并内嵌同一个 `TransactionForm`（通过新增可选草稿快照 props），底部用 `createTransactions` 单事务写入。

**Tech Stack:** TypeScript、React Native 0.86 / Expo 57、Jest（jest-expo）、Drizzle + expo-sqlite（`withTransaction`）、DeepSeek chat completions（JSON mode）。

**Spec:** `docs/superpowers/specs/2026-12-30-natural-language-multi-review-design.md`

## Global Constraints

- 本次用户已明确要求最后发布版本，因此授权 git：每个 Task 完成后在当前分支本地 `git commit`（**不 push**、不改版本号）；最终发布阶段才走 `npm run release` 的 commit/tag/push/GitHub Release 流程。日常未发版时不碰 git 的规则仍然适用于本次之外的工作。
- 每个 Task 以「测试通过 + `npm run typecheck` + 本地 commit」收尾。
- 默认验证命令：`npm run typecheck`、`npm test`；不构建 APK、不运行 `npm run release`。
- 不改数据库 schema / 迁移 / 备份 schema / `BACKUP_SCHEMA_VERSION`；基线 `BASELINE_VERSION` 升到 `4`，仅触发 `settings['suggest.baseline']` 重建。
- 所有识别交易保留 `tags: [SMART_TAG]`；用户可见文案不得出现模型服务商名。
- 审批页的展开编辑区只能复用同一个 `TransactionForm`，不得复制字段另写简化编辑器。
- 输入上限 500 字符；单次批量响应最多 20 条交易；`max_tokens` 2048。
- 界面交互已锁定：同屏折叠卡片；收起箭头朝上 `chevron-up`、展开朝下 `chevron-down`；一次只展开一笔；点头部或「完成，收起」收起；底部「保存 N 笔」统一写库；金额键盘与币种符号按钮沿用 `TransactionForm` 原有交互。
- 快捷记账（native keypad handoff）与桌面快捷方式路径不得回归；`TransactionForm` 新增 props 全部可选、默认不改变现有行为。
- 代码/注释/文档用中文，标识符英文。

## Review Focus

实现者需要额外注意、且本计划的测试必须钉住的五类输入/失败模式（按风险从高到低）：

1. **多笔混写上下文**：一句里同时有「昨天…索尔」「今天…元」或共享账户上下文，`quote` 重叠/不连续/漏掉共享词时，各条的日期/币种/金额证据不得互相串味，也不得让 `quote` 不在原文中的条目崩溃或丢字段（回退全文并照常校验）。
2. **畸形 / 过大的模型响应**：响应含嵌套对象、重复键、裸数字、`transactions` 不是数组、超过 20 条、`finish_reason=length`、空数组、全部条目 type 未知时，不得产生半截卡片或崩溃；空/全丢弃 → clarify。
3. **审批页草稿不丢、不误写库**：展开后改字段、切换另一笔、收起、删除、硬件返回、表单键盘/选择器打开时点返回，都不能丢失草稿或意外插入数据库；未补全草稿允许折叠，但保存按钮必须禁用。
4. **批量保存原子性与幂等/汇率**：任一条插入失败整批回滚且清单保留可重试；双击保存/`clientTag` 冲突不产生重复记录；外币条目未展开时 `exchangeRate` 也须与表单算法一致，不能按 1.0 入账。
5. **预测竞态、归档目标与无历史**：金额确认后推荐未到达前用户已手选类型/分类/账户，迟到结果不得覆盖手选；归档/删除的账户或分类 ID 不得被推荐；显式类型（快捷键盘/深链/用户切换）不得被类型预测改掉；完全无历史时不得崩溃或推荐坏 ID。

---

## 文件结构总览

| 文件 | 动作 | 职责 |
|---|---|---|
| `src/features/suggestions/model.ts` | 修改 | Baseline v4（date/currency/本位币金额/time/identityEntries）+ `recommendTransaction` |
| `src/features/suggestions/repository.ts` | 修改 | 基线查询补列/映射本位币金额；导出 `ensureBaseline` 入口 |
| `src/features/suggestions/hooks.ts` | 修改 | 删除旧 hooks，新增 `useTransactionSuggestion` |
| `src/features/suggestions/index.ts` | 修改 | 导出 `recommendTransaction`、`useTransactionSuggestion`、`ensureBaseline` 等 |
| `src/features/suggestions/__tests__/model.test.ts` | 修改 | 基线 v4 与 `recommendTransaction` 测试；删除旧 score 测试 |
| `src/features/currency/exchange-rate.ts` | 新建 | `resolveExchangeRate(currency, rates)` 共享汇率解析 |
| `src/features/currency/__tests__/exchange-rate.test.ts` | 新建 | 汇率解析单测 |
| `src/features/transactions/components/TransactionForm.tsx` | 修改 | 类型预测/`typeTouched`、`useTransactionSuggestion` 集成、草稿快照/`initialDraft`/`onDraftChange`/操作栏覆盖 |
| `src/features/transactions/components/AddTransactionFlow.tsx` / `addTransactionLaunch.ts` | 修改 | 普通记一笔不锁类型、显式类型锁定 `typeLocked` |
| `src/features/transactions/transaction-draft.ts` | 新建 | `TransactionFormDraft` 类型与纯转换 helper |
| `src/features/transactions/__tests__/transaction-form-save.test.tsx` / `transaction-form-draft.test.tsx` / `addTransactionLaunch.test.ts` | 修改/新建 | 表单预测与草稿模式测试 |
| `src/features/transactions/natural-language/context.ts` / `application-context.ts` / `load-context.ts` | 修改 | 账户带 `type`/`currency` 元数据 |
| `src/features/transactions/natural-language/account-evidence.ts` / `validation.ts` | 修改 | 去掉字面锚定 violation；新增 `inferredFields`；按 `quote` 证据校验 |
| `src/features/transactions/natural-language/strict-json.ts` / `field-contract.ts` / `parser.ts` / `requests.ts` / `prompts.json` | 修改 | 多条目响应契约与逐条解码/校验 |
| `src/features/transactions/natural-language/review-items.ts` | 新建 | 审批条目构建、阻塞项、保存 payload/outcome 纯函数 |
| `src/features/transactions/natural-language/review-screen.tsx` | 新建 | 同屏折叠卡片审批 UI（内嵌 TransactionForm） |
| `app/natural-language-transaction.tsx` / `labels.json` | 修改 | 新 `review` phase 接线、加载基线/规则/汇率、保存统计、文案 |
| `src/features/transactions/repository.ts` / `hooks.ts` / `index.ts` | 修改 | `createTransactions`、`useCreateTransactions` |
| `src/features/transactions/natural-language/preview-values.ts` 及测试 | 删除 | 被 review-items 取代 |
| `src/features/transactions/natural-language/__tests__/*` | 修改/新建 | 更新 fixture 与新增 `review-items.test.ts`、`review-screen.test.tsx`、重写 `preview-route.test.tsx` |
| `src/features/transactions/__tests__/batch-repository.test.ts` | 新建 | 批量写入与幂等测试 |

---

### Task 1: 推荐基线 v4（时间/币种/本位币金额/身份组）

**Files:**
- Modify: `src/features/suggestions/model.ts`
- Modify: `src/features/suggestions/repository.ts`
- Modify: `src/features/suggestions/__tests__/model.test.ts`

**Interfaces:**
- Consumes: 现有 `SuggestTransactionType`、`SuggestType`、`baseline` settings 键（键名不变）。
- Produces:
  ```ts
  export const BASELINE_VERSION = 4;
  export type BaselineRow = {
    type: SuggestTransactionType;
    categoryId: string | null;
    accountId: string;
    toAccountId: string | null;
    /** 本位币分：取 transactions.amountBaseCents；<=0 时退回原 amount */
    amount: number;
    /** 交易币种（CNY/PEN/...） */
    currency: string;
    dateKey: string;
    /** Unix 毫秒 transactions.date */
    date: number;
  };
  export type TimeStats = {
    hours: number[]; // length 24
    weekdays: number[]; // length 7 (0=Sunday)
    currencies: Record<string, number>;
  };
  export type TargetStats = { count: number; amounts: AmountStat[]; lastDateKey: string } & TimeStats;
  export type IdentityBaselineEntry = TargetStats & {
    type: SuggestTransactionType; categoryId: string | null; accountId: string; toAccountId: string | null;
  };
  export type Baseline = {
    v: typeof BASELINE_VERSION;
    entries: Record<CategorySuggestType, BaselineEntry[]>;
    accountEntries: Record<SuggestType, AccountBaselineEntry[]>;
    transferPairs: TransferPairBaselineEntry[];
    identityEntries: IdentityBaselineEntry[];
  };
  export function buildBaseline(rows: BaselineRow[]): Baseline;
  ```
  `BaselineEntry` / `AccountBaselineEntry` / `TransferPairBaselineEntry` 都扩展 `TargetStats`。
- 修改 `fetchBaselineRows`：select 增加 `currency: transactions.currency, amountBaseCents: transactions.amountBaseCents, date: transactions.date`，映射 `amount: row.amountBaseCents > 0 ? row.amountBaseCents : row.amount`。

- [ ] **Step 1: 写失败测试**（`model.test.ts`：改 `row()` helper 增加 `date`/`currency` 参数并同步旧 `buildBaseline` 用例；旧的 `scoreCategories`/`scoreAccounts`/`scoreTransferPairs`/`pickAutoSelect*` 测试**本 Task 暂时保留**（旧函数与导出继续存在，Task 12 再清理）；新增：）
  - `buildBaseline` 以 `date` 的本地小时/星期计数：`hours[12]`、`weekdays[getDay()]`、`currencies['CNY']` 随行数累加；`lastDateKey` 取该目标最大 `dateKey`。
  - `identityEntries`：expense/income 按 `type + categoryId + accountId` 聚合；transfer 按 `type + categoryId + accountId + toAccountId` 聚合；`categoryId === null` 的行不进入 identityEntries；含 transfer 的 `toAccountId` 与 `type`。
  - `shouldRebuild`：`v: 3` 的旧 `StoredBaseline` 返回 `true`。
  - 示例断言：`buildBaseline([row('expense','coffee',1500,'2026-07-11','wallet',new Date(2026,6,11,12),'CNY')]).identityEntries[0]` `toMatchObject({ type:'expense', categoryId:'coffee', accountId:'wallet', toAccountId:null, count:1, hours: expect.arrayContaining([...]) })`，其中 `hours[12]===1`。
- [ ] **Step 2: 运行失败**  
  `npx jest src/features/suggestions/__tests__/model.test.ts --runInBand`  
  预期：FAIL（`identityEntries`/新字段缺失、版本仍为 3）。
- [ ] **Step 3: 实现**  
  `model.ts` 扩展 `TargetStats` 与 `finalize`（聚合时累加 hours/weekdays/currencies，并记录条目标级 `lastDateKey`）；`buildBaseline` 构造 `identityEntries`；`repository.ts` 的 `fetchBaselineRows` 补选列并映射 `amount`。
- [ ] **Step 4: 运行通过**  
  `npx jest src/features/suggestions/__tests__/model.test.ts --runInBand` → PASS。
- [ ] **Step 5: 类型检查**  
  `npm run typecheck` → 通过（旧 `score*` 导出继续保留，不破坏旧 hooks/测试；Task 12 统一清理未用旧导出）。

---

### Task 2: `recommendTransaction` 纯预测函数

**Files:**
- Modify: `src/features/suggestions/model.ts`
- Modify: `src/features/suggestions/__tests__/model.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `Baseline`、`IdentityBaselineEntry`、`TargetStats`。
- Produces:
  ```ts
  export type SuggestionSource = 'statistics' | 'recent' | 'none';
  export type TransactionSuggestionInput = {
    /** null = 类型也待预测；否则固定在该类型内 */
    type: SuggestTransactionType | null;
    amountBaseCents: number;
    currency: string;
    today: string; // YYYY-MM-DD，用于最近/衰减
    hour: number; // 0-23，交易/当前本地小时
    weekday: number; // 0-6，0=Sunday
    /** 已确定的字段：传入时结果原样返回该值，不重新预测 */
    fixed?: { categoryId?: string | null; accountId?: string | null; toAccountId?: string | null };
    /** 只允许的候选 ID（过滤归档/删除目标）；缺省不限制 */
    allowed?: { categoryIds?: ReadonlySet<string>; accountIds?: ReadonlySet<string> };
  };
  export type TransactionSuggestion = {
    type: SuggestTransactionType;
    categoryId: string | null;
    accountId: string | null;
    toAccountId: string | null;
    typeSource: SuggestionSource;
    categorySource: SuggestionSource;
    accountSource: SuggestionSource;
    toAccountSource: SuggestionSource;
    /** 归一化 0..1；选中的目标（含最近兜底）得分为 1，供现有 orderByScore/pickAutoSelect 复用 */
    categoryScores: ReadonlyMap<string, number>;
    accountScores: ReadonlyMap<string, number>;
    transferPairs: readonly TransferPairScore[];
  };
  export function recommendTransaction(baseline: Baseline, input: TransactionSuggestionInput): TransactionSuggestion;
  ```
  保留 `orderByScore`、`pickAutoSelect`、`pickAutoSelectId`、`pickAutoSelectTransferPair`、`transferSourceScores`、`transferDestinationScores`、`TransferPairScore` 及既有测试；**旧 `scoreCategories`、`scoreAccounts`、`scoreTransferPairs` 也暂时保留不改**（旧 hooks 仍引用它们，保证 Task 3 的 typecheck 绿色；Task 12 清理）。
- 算法要点（实现自由，测试钉行为）：金额相似度用对数正态核（本位币分、精确命中加权）× 时段/工作日软权重 × 币种软权重 × 常用度先验/衰减，归一化；`type=null` 用 `identityEntries` 跨三类型评分，最高身份组给 type+category+account(+toAccount)；身份组不够置信时以类型聚合分选 type 再在该 type 内选；固定 `type` 只看该类型；`fixed` 字段原样返回；`allowed` 过滤候选（含 type 选择与兜底）；无金额证据或分数不足 → 最近 30 天最常见目标（`amounts` 里 `lastDateKey` 在 30 天内者按 count 汇总；无则取最晚 `lastDateKey`；type 未定时跨 `identityEntries`，已定则限于该 type）；完全无历史 → `type:'expense'`（或传入 type）、category/account/toAccount 全 null、sources 全 `'none'`。

- [ ] **Step 1: 写失败测试**（写在 `model.test.ts` 新 `describe('recommendTransaction')`，使用 `buildBaseline` 造数据；`TODAY='2026-07-12'`）：
  1. `type=null` 金额 5000：3 笔近期 `income/salary/工资卡` 5000 vs 1 笔较旧 `expense/shopping/钱包` 5000 → `type:'income'`、`categoryId:'salary'`、`accountId:'工资卡'`、`typeSource:'statistics'`。
  2. transfer 类型：金额 100000 的 `transfer/repayment/工资卡→信用卡` → `type:'transfer'`, `toAccountId:'信用卡'`。
  3. `type:'expense'` 固定时忽略更相似的 income 记录，结果不为 income。
  4. 联合身份：金额 1500 历史 5 笔 `(food, wechat)` + 1 笔 `(food, alipay)` + 1 笔 `(shopping, alipay)` → `categoryId:'food'` 且 `accountId:'wechat'`（来自同一组）。
  5. `fixed.categoryId:'shopping'` 时 `accountId:'alipay'`（条件化）；且结果 `categoryId === 'shopping'`。
  6. 时段：同金额两组，一组 `12:00` 多、一组 `22:00` 多；输入 `hour=12` 选前者。
  7. 币种/跨币种：同 `amountBaseCents` 下，一组历史 `currency:'PEN'`、一组 `'CNY'`；输入 `currency:'PEN'` 选 PEN 组。另：历史 ¥15（1500 分）记在账户 A、S/15（折算 2900 分）记在 B，输入 2900 分 + `currency:'PEN'` → B。
  8. 最近兜底：无相近金额时，30 天内有 3 笔的 `(shopping, alipay)` 胜过更旧但更多笔的 `(food, wechat)`；完全空基线 → `expense` + null + `'none'`。
  9. `allowed.accountIds` 排除归档账户 'old'（只有它相似时返回 null 或允许的兜底，绝不返回 'old'）。
  10. 选中的目标在 `categoryScores/accountScores` 中为 `1`（或 `transferPairs` 中对应 pair score 为 1）。
- [ ] **Step 2: 运行失败**  
  `npx jest src/features/suggestions/__tests__/model.test.ts --runInBand` → FAIL（`recommendTransaction` 不存在）。
- [ ] **Step 3: 实现**  
  实现 `recommendTransaction` 及内部辅助（分数归一化、`recentFallback`、允许集合过滤）。注意无 `amountBaseCents > 0` 时直接走最近兜底；`type` 固定时 typeSource 记 `'none'`。
- [ ] **Step 4: 运行通过**  
  `npx jest src/features/suggestions/__tests__/model.test.ts --runInBand` → PASS。
- [ ] **Step 5: 类型检查**  
  `npm run typecheck` → 通过（旧 hooks/旧 score 实现仍保留；`recommendTransaction` 为新增导出）。

---

### Task 3: 共享汇率 helper 与 `useTransactionSuggestion` hook

**Files:**
- Create: `src/features/currency/exchange-rate.ts`
- Create: `src/features/currency/__tests__/exchange-rate.test.ts`
- Modify: `src/features/suggestions/hooks.ts`
- Modify: `src/features/suggestions/index.ts`

**Interfaces:**
- Consumes: Task 2 的 `recommendTransaction`、`TransactionSuggestion`、`TransactionSuggestionInput`；`ensureBaseline`（已在 `suggestions/repository.ts`）。
- Produces:
  ```ts
  // src/features/currency/exchange-rate.ts
  export function resolveExchangeRate(currency: string, rates: Readonly<Record<string, number>> | null | undefined): number;

  // src/features/suggestions/hooks.ts
  export type UseTransactionSuggestionOptions = {
    type: SuggestTransactionType | null;
    fixed?: { categoryId?: string | null; accountId?: string | null; toAccountId?: string | null };
    amountBaseCents: number | null;
    currency: string;
    allowedCategoryIds?: ReadonlySet<string>;
    allowedAccountIds?: ReadonlySet<string>;
    enabled: boolean;
  };
  export function useTransactionSuggestion(opts: UseTransactionSuggestionOptions): TransactionSuggestion | null;
  ```
  `resolveExchangeRate`：`currency.toUpperCase() === 'CNY'` → `RATE_SCALE`，否则 `parseRateToScaled(String(rates?.[code] ?? ''))`（与 `TransactionForm` 现有 `exchangeRateScaled` 表达式逐字一致；缺失/非法回退 `RATE_SCALE`）。
  `useTransactionSuggestion`：queryKey `['suggest-baseline']` + `ensureBaseline`（沿用旧 hooks 配置 `staleTime: Infinity`）；`enabled=false` / 无基线 / `amountBaseCents == null || <= 0` → `null`；否则以 `todayKey()`、`new Date()` 的 `getHours()`/`getDay()` 调 `recommendTransaction`（`useMemo` 依赖所有原始字段，不依赖 `fixed` 对象身份；拆成 `fixedCategoryId` 等内部变量）。**本 Task 保留旧的 `useCategorySuggestion`/`useAccountSuggestion` 导出与实现**（TransactionForm 仍用它们，Task 4 切换后在 Task 12 清理），并新增 `useTransactionSuggestion` 导出。`index.ts` 导出 `recommendTransaction`、`Baseline`/`TransactionSuggestion` 类型、`useTransactionSuggestion`、`ensureBaseline`（baseline rebuild 入口）；currency 的 `resolveExchangeRate` 由 `@/features/currency` 导出（从 `currency/index.ts` 追加 export）。

- [ ] **Step 1: 写失败测试**
  - `exchange-rate.test.ts`：`CNY` 返回 `RATE_SCALE`；`PEN` + `{PEN:1.93}` 返回 `1_930_000`；`USD` + `{}` 返回 `RATE_SCALE`；小写 `pen` 也命中。
  - `suggestions/__tests__/hooks.test.tsx`（新建；或如现有测试风格直接测纯 helper 易）至少：组装输入后 `amountBaseCents` 为空/非正返回 null；有基线时用 `recommendTransaction` 的输出（可 mock `recommendTransaction` 验证入参含 today/hour/weekday/fixed/allowed）。
- [ ] **Step 2: 运行失败** `npx jest src/features/currency/__tests__/exchange-rate.test.ts src/features/suggestions/__tests__/hooks.test.tsx --runInBand` → FAIL。
- [ ] **Step 3: 实现** 新增 helper 与 hook；改 `index.ts`；保留 `TransferPairScore` 等导出。
- [ ] **Step 4: 运行通过** 同上命令 → PASS；`npm run typecheck` → PASS（旧 hooks 照旧，新 hook 为新增导出）。
- [ ] **Step 5: 全量建议测试** `npx jest src/features/suggestions --runInBand` → PASS。

---

### Task 4: 手动记一笔：预测类型 + 联动分类/账户（`TransactionForm` / `AddTransactionFlow`）

**Files:**
- Modify: `src/features/transactions/components/TransactionForm.tsx`
- Modify: `src/features/transactions/components/AddTransactionFlow.tsx`
- Modify: `src/features/transactions/addTransactionLaunch.ts`
- Modify: `src/features/transactions/__tests__/transaction-form-save.test.tsx`、`transaction-form-type-transition.test.tsx`、`addTransactionLaunch.test.ts`
- Test: edit/add tests in those files (mock `@/features/suggestions` new hook).

**Interfaces:**
- Consumes: `useTransactionSuggestion`, `resolveExchangeRate`, `recommendTransaction` semantics。
- Produces:
  - `TxFormInitialValues` 增加 `typeLocked?: boolean`。
  - `AddTransactionLaunch` 增加 `initialTypeExplicit: boolean`（`parseAddTransactionLaunch`: `params.type === 'expense' || params.type === 'income'`；缺失 → `initialType:'expense'` 且 `initialTypeExplicit:false`）。
  - `TransactionForm` 新增内部状态 `typeTouched: boolean`（初始 `initialValues?.typeLocked === true`；会话重置同）；`switchType` 用户切换设 `typeTouched=true`；自动切换调用新的 `applyTypeSwitch(next, { touched: false })`；`TxFormInitialValues.typeLocked` 用于初始锁定。

**行为（实现者按此接线，测试钉住）**
- `suggestEnabled = prefillPolicy === 'suggest' && mode === 'create'`。
- `amountBaseCents = confirmedAmountCents != null && confirmedAmountCents > 0 ? toBaseCents(confirmedAmountCents, resolveExchangeRate(currency, ratesCache?.rates)) : null`。
- 计算 `baseSuggestion = useTransactionSuggestion({ type: suggestEnabled && !typeTouched ? null : type, fixed: { categoryId: categoryTouched ? categoryId : null, accountId: accountTouched ? accountId : null, toAccountId: accountTouched ? toAccountId : null }, amountBaseCents, currency, allowedCategoryIds, allowedAccountIds, enabled: suggestEnabled })`。`allowedCategoryIds` = 当前 `categoryTree` 所有节点 id（父+子）；`allowedAccountIds` = `accounts.map(a=>a.id)` 的 Set。
- `typeSettled = !suggestEnabled || typeTouched || baseSuggestion === null || baseSuggestion.type === type`。
- `rulePick = useRuleSuggestion({ type, amountCents: confirmedAmountCents, note, enabled: categorySuggestEnabled && typeSettled })`（规则在类型稳定后才生效）。
- `suggestion = useTransactionSuggestion({ type: suggestEnabled && !typeTouched ? null : type, fixed: { categoryId: categoryTouched ? categoryId : rulePick?.categoryId ?? null, accountId: accountTouched ? accountId : null, toAccountId: accountTouched ? toAccountId : null }, amountBaseCents, currency, allowedCategoryIds, allowedAccountIds, enabled: suggestEnabled })`（第二次调用让账户条件化于规则/预测分类；共享 react-query 缓存）。
- 类型自动切换 effect：`if (suggestEnabled && !typeTouched && suggestion && suggestion.type !== type && suggestion.typeSource !== 'none') applyTypeSwitch(suggestion.type, { touched: false })`；`typeSource === 'none'` 时保留默认 `expense` 不切换（无历史兜底）。
- 分类 effect：兜底「其他」effect 保留但排在最后可覆盖顺序中（现有先兜底、后规则、后统计）；规则 effect 仅在 `categorySuggestEnabled && typeSettled && !categoryTouched && rulePick` 时套用（origin `rule`）；统计 effect 改为 `if (!categorySuggestEnabled || !typeSettled || categoryTouched || rulePick || !suggestion) return; const pick = pickAutoSelect(categoryTree, suggestion.categoryScores); if (!pick) return; setCategoryId(pick.categoryId); setCategoryOrigin('suggestion'); suggestionOfferedRef.current = true;`（`suggestion.categoryScores` 中选中项分数 1 保证 `pickAutoSelect` 命中；若 recommend 无推荐则无高分项）。
- 账户 effect：`if (!suggestEnabled || accountTouched || !suggestion || !typeSettled) return;`  
  - `type === 'transfer'`：直接从 `suggestion` 取 `accountId`/`toAccountId`（若非法不在 `validAccountIds` 或相同则跳过）；两者都有才应用；若 `suggestion.transferPairs` 仍需排序，`transferPairs = suggestion.transferPairs`。  
  - 非转账：`if (suggestion.accountId && validAccountIds.has(suggestion.accountId)) setAccountId(suggestion.accountId)`。  
  - 现有 `orderedAccounts` / `orderedDestinationAccounts` 改用 `suggestion?.type === type ? suggestion.accountScores : EMPTY` 与 `suggestion?.type === type ? suggestion.transferPairs : []`（type 与结果不一致的过渡帧用空；transfer source/destination scores 仍经 `transferSourceScores/transferDestinationScores`）；`effectiveAccountId` 保留 `accounts[0]` 首用兜底仅在建议为 none（无历史）时体现：改为 `accountId ?? (prefillPolicy === 'suggest' && !suggestion?.accountId ? accounts[0]?.id : null)`，无历史保持旧观感、有推荐时不被 accounts[0] 抢先（mutation 以推荐到达为准）。
  - 用户手选逻辑不变：`setAccountTouched(true)`、`setCategoryTouched(true)`；由于 `fixed` 传入，另一字段的推荐会条件化；手选后 effect 不再覆盖。
- `AddTransactionFlow`：`goForm(type, cents, typeLocked)`；keypad `confirm()` 正数 `goForm('expense', result, false)`；负数 `promptSwitchOnNegative` 的 `onSwitch` 传 `typeLocked: true`；初始 stage（`initialAmountCents !== null`）`initial: { type: initialType, amount: initialAmountCents, currency: initialCurrency, typeLocked: initialTypeExplicit }`。
- 更新 `@/features/suggestions` mock（两处表单测试）：提供 `useTransactionSuggestion: jest.fn(() => null)`、`orderByScore`、`pickAutoSelect`、`transferSourceScores`、`transferDestinationScores`；删除旧 `useAccountSuggestion/useCategorySuggestion/pickAutoSelectId/pickAutoSelectTransferPair` mock 引用（若 source 不再使用）。

- [ ] **Step 1: 写失败测试**
  - `addTransactionLaunch.test.ts`：`?type=income` → `{initialType:'income', initialTypeExplicit:true}`；无 type → `{initialType:'expense', initialTypeExplicit:false}`。
  - `transaction-form-save.test.tsx`（或新 `transaction-form-type-prediction.test.tsx`，mock `useTransactionSuggestion`）：
    1. `mode=create` `prefillPolicy=suggest` `initialValues={amount:5000}`（无 typeLocked），mock 返回 `{type:'income', typeSource:'statistics', categoryId:'salary', accountId:'bank', accountScores:new Map([['bank',1]]), categoryScores:new Map([['salary',1]]), transferPairs:[], ...}`，accounts/categories 含对应项 → 渲染后类型切为 income（收入 segment 选中 / `onSubmit` 保存后 input.type === 'income'）、categoryId/accountId 被选中。
    2. `initialValues={type:'expense', amount:5000, typeLocked:true}` 即使建议 income 也不切换类型；用户点类型 tab 切换后 `typeTouched=true`，后续建议不再改类型。
    3. 预测到达前用户已手选类型/分类/账户：mock 初始返回 null，手选后 hook 返回推荐，断言不覆盖手选值。
    4. `type=transfer` 预测：返回 transfer + accountId/toAccountId + transfer category → 三项选中。
    5. `allowed` 过滤：mock 返回推荐 id 不在 accounts 时不得选中该 id（无历史/归档场景）。
    6. 无历史：建议 `{type:'expense', typeSource:'none', categoryId:null, accountId:null...}` → 保持默认 expense、分类走「其他」兜底（或 explicit 空）。
    7. 规则优先：mock rules 返回规则分类时，统计推荐分类不得覆盖；规则 enable 仅在类型稳定后（建议类型与当前不同时首帧不应用规则）。
- [ ] **Step 2: 运行失败** `npx jest src/features/transactions/__tests__/addTransactionLaunch.test.ts src/features/transactions/__tests__/transaction-form-save.test.tsx src/features/transactions/__tests__/transaction-form-type-transition.test.tsx --runInBand` → FAIL。
- [ ] **Step 3: 实现** 修改 `addTransactionLaunch.ts`、`AddTransactionFlow.tsx`、`TransactionForm.tsx` 与测试 mocks（按上方行为接线；引入 `toBaseCents`、`resolveExchangeRate`）。
- [ ] **Step 4: 运行通过** 同上命令 → PASS；再跑 `npx jest src/features/suggestions/__tests__/model.test.ts --runInBand` 确保 Task 2 未回归。
- [ ] **Step 5: 类型检查** `npm run typecheck` → PASS。

---

### Task 5: 账户目录元数据与语义匹配校验

**Files:**
- Modify: `src/features/transactions/natural-language/context.ts`
- Modify: `src/features/transactions/natural-language/application-context.ts`
- Modify: `src/features/transactions/natural-language/load-context.ts`
- Modify: `src/features/transactions/natural-language/field-contract.ts`（先只改账户允许集合，批量契约在 Task 6）
- Modify: `src/features/transactions/natural-language/validation.ts`
- Modify: `src/features/transactions/natural-language/account-evidence.ts`
- Modify tests: `__tests__/application-context.test.ts`、`__tests__/validation.test.ts`、`__tests__/field-contract.test.ts`、`validation-parity.json` 预期更新（如影响）

**Interfaces:**
- Produces:
  ```ts
  export type NaturalLanguageAccount = {
    id: string; name: string;
    type?: AccountType;      // from '@/db/account-types'
    currency?: string;
    active?: boolean;
    aliases?: readonly string[];
  };
  // account-evidence.ts
  export function auditAccountEvidence(text, context, decision): {
    mentions: AccountMention[];
    confirmationFields: AccountField[];
    inferredFields: AccountField[];
    directionVerified: boolean;
  };
  ```
  `application-context.ts`: `AccountCandidate` 含 `type`；`createApplicationContext` 输出账户 `{ id, name, type: normalizeAccountType(row.type), currency: row.currency }`；`load-context.ts` select 增加 `type`。
  `validation.ts`: 删除 `account_not_grounded`/`to_account_not_grounded`；保留 `account_ambiguous`；`accountEvidence` 返回值包含 `inferredFields`。
  `field-contract.ts`: decoder 的 `account/to_account` 允许集合改为全部 `mapping.context.accounts` 的 wire id（去掉「名称字面出现且同名唯一」过滤）。
- `auditAccountEvidence` 规则：对每个非空 `decision[field]`，`unique = mentions.some(m => m.candidate_ids.length===1 && m.candidate_ids[0]===decision[field])`；若 `uncertainty || identityConflict` → `confirmationFields`；否则若 `!unique` → `inferredFields`；两数组排序。转账 direction 逻辑保持原样。

- [ ] **Step 1: 写失败测试**
  - `application-context.test.ts`: 输入账户带 `type:'credit_card'`/`'bank'`/`currency`；断言 `result.context.accounts[0]` 包含 `type:'credit_card'`、`currency:'USD'`；已归档账户仍被排除；不支持 type 归一到 `'other'`。
  - `validation.test.ts` 新增：
    ```ts
    const ctx = { now:"2026-10-18T12:00:00+08:00", categories:[...], accounts:[{ id:'cmb', name:'招行信用卡', type:'credit_card', currency:'CNY', active:true }] };
    // decision.account = 'cmb' 原文「用招商银行信用卡吃饭 15 元」
    expect(result.violations).not.toContain('account_not_grounded');
    expect(result.accountId).toBe('cmb');
    expect(result.accountEvidence.inferredFields).toEqual(['account']);
    // 原文「招行信用卡 吃饭」→ inferredFields []
    // 原文「忘了哪张卡 吃饭」+ account cmb → confirmationFields contains 'account' 且 issues contains 'account_confirmation_required'
    ```
  - `field-contract.test.ts`: context 含 `招行信用卡`（wire id 如 `招行信用卡`）且原文「招商银行信用卡…」，解码 item `account:"招行信用卡"` 不再被丢弃；`to_account` 同理；unknown id 仍为 null。
  - 旧 parity fixture 中因 `account_not_grounded`/`to_account_not_grounded` 产生的 expected 差异：更新 `validation-parity.json` 中相应 `violations`（并给 `accountEvidence` 加 `inferredFields` 字段的期望，若 parity 比较整个 business 对象需同步 fixture 结构）。
- [ ] **Step 2: 运行失败** `npx jest src/features/transactions/natural-language/__tests__/application-context.test.ts src/features/transactions/natural-language/__tests__/validation.test.ts src/features/transactions/natural-language/__tests__/field-contract.test.ts --runInBand` → FAIL。
- [ ] **Step 3: 实现** 按 Interfaces 修改各文件；更新 `application-context.test.ts` 里旧 `createApplicationContext` 调用补 `type`。
- [ ] **Step 4: 运行通过** 同上命令 → PASS。
- [ ] **Step 5: 类型检查** `npm run typecheck`（上下文新增 optional 字段不破坏调用方）。

---

### Task 6: 多笔识别契约（`transactions` 数组 + `quote` + 500 字 + 提示词）

**Files:**
- Modify: `src/features/transactions/natural-language/strict-json.ts`
- Modify: `src/features/transactions/natural-language/field-contract.ts`
- Modify: `src/features/transactions/natural-language/requests.ts`
- Modify: `src/features/transactions/natural-language/prompts.json`
- Modify: `src/features/transactions/natural-language/parser.ts`
- Modify: `src/features/transactions/natural-language/validation.ts`（增加 `options.amountCandidates`，删除 `not_clear_single`）
- Modify: `app/natural-language-transaction.tsx`（**最小接口适配**：旧 `parse` 回调改读 `result.items[0]?.preview`；`result.items` 为空或首个 preview 无法预览时走 clarify；旧 preview UI 保留到 Task 11 整体替换）
- Modify tests: `field-contract.test.ts`、`parser.test.ts`、`validation.test.ts`、`deepseek.test.ts`（如断言 max tokens）、`preview-route.test.tsx`（仅把 `parseTransactionText` 的 mock 返回值改为 `{ items: [{ decision: …, quote: null, preview: … }], … }`，旧行为断言保持不变；Task 11 再重写整个文件）。

**Interfaces:**
- `strict-json.ts`:
  ```ts
  export function parseModelBatchFields(input: string): Record<string, string | null>[];
  ```
  限制响应长度 ≤ 32768；顶层只接受 `{"transactions": [...]}`（未知顶层标量键忽略）；数组 ≤ 20 项（超过抛错）；每项按现有扁平标量严格规则（拒绝嵌套/数组/重复键/非 `amountCents` 裸数字/控制字符/尾逗号），但 `amountCents` 允许裸数字；保留 `parseModelFields` 旧导出供旧测试（或迁移测试后保留）。
- `field-contract.ts`:
  ```ts
  export type DecodedTransactionItem = {
    type: NaturalLanguageTransactionType | null;
    amount: string | null;
    amountCents: number | null;
    currency: string | null;
    category: string | null;   // 已映射回真实 id
    account: string | null;    // 已映射回真实 id
    to_account: string | null; // 已映射回真实 id
    note: string | null;
    quote: string | null;
  };
  // createFieldContract(text, context) 返回：
  { decodeTransactions(response: string): DecodedTransactionItem[]; candidates: AmountCandidate[]; context: NaturalLanguageContext }
  ```
  `decodeTransactions`：`parseModelBatchFields` → 逐项映射；`type` 不在三值内 → 该项丢弃；`quote` 清洗控制字符/trim/≤300 code points 且 `text.includes(quote)` 才保留，否则 `null`；`amountCents` 规则沿用（1..9 位正整数/裸数字），`raw.amountCents == null` 时若证据文本（`quote ?? text`）恰有 1 个金额候选则填该候选 cents；`raw.amount` 仅保留全局候选 id；category/account/to_account 候选外置 null（账户现在为全部）；currency 白名单归一化；note 同旧清洗截断。
- `requests.ts`: `export const MAX_INPUT_CHARACTERS = 500`；`assertNaturalLanguageInput` 1..500；`max_tokens: 2048`；system 候选账户为 `{ id, name, type: row.type ? zh.accounts.types[row.type] : zh.accounts.types.other, currency: row.currency }`（使用 `contract.context.accounts`）；保留 `temperature:0`、`response_format`、`thinking:disabled`。
- `prompts.json`: `transactionSystem` 改为 `{"transactions":[...]}` 结构（每条字段：`type/amount/amountCents/currency/category/account/to_account/note/quote`，**无 status**）；删除旧 status/多笔 clarify 段落；加入：只输出已发生交易、非交易/计划/否定/闲聊返回 `{"transactions":[]}`；已发生但缺信息仍输出且缺字段 null；`quote` 必须是原文逐字连续片段、允许重叠、包含该条的金额/日期时段/币种/账户及共享上下文；账户从全部候选按语义选择、原文不必逐字出现、无法判断填 null；保留 amountCents 结算推理、currency、category、note 规则。`transactionExamples` 更新为设计文档 5.2 的示例列表（多笔示例、空示例、缺字段示例、招行信用卡→语义账户示例）。
- `validation.ts`: `validateNaturalLanguageDecision(text, context, decision, options?: { amountCandidates?: readonly AmountCandidate[] })`；金额证据优先用 `options.amountCandidates`（按 `decision.amount` 找），否则按 `text` 现算；删除 `status !== 'single' → not_clear_single`；其余同现状 + Task 5 改动。
- `parser.ts`:
  ```ts
  export type NaturalLanguageParsedItem = {
    decision: FieldDecision;
    quote: string | null;
    preview: ReturnType<typeof validateNaturalLanguageDecision>;
  };
  export function createNaturalLanguageParser(transport, model) {
    return async function parseNaturalLanguageTransaction(text, context, options?): Promise<{
      items: NaturalLanguageParsedItem[];
      modelCalled: boolean;
      inputGuard: string | null;
      elapsedMs: number;
    }>;
  }
  ```
  流程：`completedModelContent` → `contract.decodeTransactions(content)` → 对每条 `validate(item.quote ?? text, context, item, { amountCandidates: contract.candidates })` → 返回 items；blocked 输入 → `items:[]`；`decision` 字段不含 quote（`decision` 传对象去掉 `quote`/`preview`，或 `validate` 接受带 quote 的多余字段——实现时明确 `FieldDecision` 类型）。`FieldDecision` 去掉 `status` 字段。

- [ ] **Step 1: 写失败测试**
  - `field-contract.test.ts` 重写为批量契约：
    - 完整响应解码 1-2 条、映射回真实 category/account id、`quote` 保留。
    - `quote` 不在原文 → `quote:null`；含控制字符被清洗；超 300 字截断。
    - `transactions:[]` → `[]`。
    - `type` 未知/缺失的条目被丢弃；混合有效/无效只留有效。
    - 畸形：非对象/缺 transactions/transactions 非数组/嵌套对象/重复键/非 amountCents 裸数字/21 条/超 32768 字符 → `parseModelBatchFields` 或 `decodeTransactions` 抛错。
    - 20 条合法上限通过。
    - 账户语义：`招行信用卡` wire id 可解码（依赖 Task 5）；候选外 id 置 null。
    - `amountCents` 缺失且 quote 内唯一金额 → 推导 cents；quote 含多个金额时不推导。
  - `parser.test.ts`：
    - 单条响应 `{"transactions":[{"type":"expense","amountCents":"3000","quote":"30"}]}` → `items.length===1`、`preview.amountCents===3000`、issues 含 `account_required/category_required`（context 空）。
    - 多句混合上下文：context 含 accounts/categories；文本「昨天用现金吃饭 15 元，今天打车 12 元」；模型返回两条各带各自 quote/type/category/account/amountCents → 第一条 `preview.dateMs` 对应昨天、currency CNY、category/account 正确；第二条对应今天。
    - quote 缺失/不在原文 → 用全文校验不抛错；共享上下文可重叠 quote。
    - 空数组 → `items: []`；blocked 保留边界 → `modelCalled:false`, `items:[]`；截断 `finish_reason:length` 仍抛 `Incomplete`。
  - `validation.test.ts`: `options.amountCandidates` 覆盖按 id 找证据；无 `options` 旧调用行为一致；删除 `not_clear_single` 相关期望（改为无该 issue）。
  - `requests`/`parser` 断言：`max_tokens:2048`、500 字界限（200→500 成功、501 失败）、账户目录项含 `type/currency`。
- [ ] **Step 2: 运行失败** 对应测试命令 → FAIL。
- [ ] **Step 3: 实现** 按 Interfaces 修改各文件；同步做 `app/natural-language-transaction.tsx` 旧 preview 分支的最小适配与 `preview-route.test.tsx` mock 返回值适配（行为断言不变）。
- [ ] **Step 4: 运行通过** 对应测试命令 + `npx jest src/features/transactions/natural-language/__tests__/preview-route.test.tsx --runInBand` → PASS（旧单笔 UI 行为在过渡期仍工作）。
- [ ] **Step 5: 类型检查** `npm run typecheck` → PASS。

---

### Task 7: `review-items` 纯构建（规则/推荐/阻塞项/保存 payload）

**Files:**
- Create: `src/features/transactions/transaction-draft.ts`
- Create: `src/features/transactions/natural-language/review-items.ts`
- Test: `src/features/transactions/natural-language/__tests__/review-items.test.ts`
- Modify: `src/features/transactions/index.ts`（导出 `TransactionFormDraft` 类型）

**Interfaces:**
```ts
// transaction-draft.ts
import type { TransactionType, CategorySource } from '@/db/schema';
export type TransactionFormDraft = {
  type: TransactionType;
  amountText: string;
  feeText: string;
  accountId: string | null;
  toAccountId: string | null;
  categoryId: string | null;
  projectId: string | null;
  dateText: string;   // YYYY-MM-DD
  timeText: string;   // HH:mm
  dateSelected: boolean;
  note: string;
  tags: string[];
  currency: string;
  categorySource: CategorySource | null;
};

// review-items.ts
export type ReviewItem = {
  key: string;                 // `${parseId}:${index}`（组件用 `review-item-${key}` testID）
  clientTag: string;           // `natural-language:${parseId}:${index}`
  quote: string | null;
  draft: TransactionFormDraft;
  recognized: { categoryId: string | null; accountId: string | null; toAccountId: string | null };
  rule: { ruleId: string; categoryId: string } | null;
  recommended: { categoryId: string | null; accountId: string | null; toAccountId: string | null };
  inferred: { account: boolean; toAccount: boolean };
  flags: { dateNeedsConfirmation: boolean; directionNeedsConfirmation: boolean };
};
export type ReviewItemIssue =
  | 'date_confirmation_required' | 'amount_required' | 'category_required'
  | 'destination_required' | 'account_required' | 'same_transfer_account'
  | 'invalid_fee' | 'invalid_date';
export type BuildReviewItemsInput = {
  items: readonly NaturalLanguageParsedItem[];
  context: NaturalLanguageContext;
  baseline: Baseline;
  rules: readonly (MatchableRule & { id: string })[];
  parseId: string;
  now: Date;
  rates: Readonly<Record<string, number>>;
};
export function buildReviewItems(input: BuildReviewItemsInput): ReviewItem[];
export function reviewItemIssues(item: ReviewItem): ReviewItemIssue[];
export type ReviewItemOutcome = {
  suggestionOffered: boolean; suggestionAccepted: boolean;
  nlOffered: boolean; nlAccepted: boolean; ruleId: string | null;
};
export type ReviewSaveBuild =
  | { ok: true; inputs: TxInput[]; outcomes: ReviewItemOutcome[] }
  | { ok: false; key: string; error: TransactionValidationError | 'date_confirmation_required' };
export function buildReviewSave(items: readonly ReviewItem[], rates: Readonly<Record<string, number>>): ReviewSaveBuild;
```
**构建规则**
- 丢弃 `preview.type === null` 的条目；类型存在才保留。
- `recognized.categoryId` = 若 `preview.violations.includes('category_type_mismatch')` 则 null，否则 `preview.categoryId`；
  `recognized.accountId` = 若 `preview.issues.includes('account_confirmation_required')` 或 `preview.violations.includes('account_ambiguous')` 或 `preview.violations.includes('same_transfer_account')` 则 null，否则 `preview.accountId`；`recognized.toAccountId` 同理（`to_account_confirmation_required` / `to_account_ambiguous` / `same_transfer_account`；仅 transfer 保留，否则 null）。`account_direction_confirmation_required` / `to_account_direction_confirmation_required` 只置 `flags.directionNeedsConfirmation=true`，不清空。
- `flags.dateNeedsConfirmation = preview.dateMs === null`。`inferred.account = recognized.accountId != null && preview.accountEvidence.inferredFields.includes('account')`；`toAccount` 同理。
- 初始草稿：`type: preview.type`；`amountText: preview.amountCents != null ? formatCents(preview.amountCents, { grouping: false }) : ""`；`currency: preview.currency`；`accountId: recognized.accountId`；`toAccountId: preview.type === 'transfer' ? recognized.toAccountId : null`；`categoryId: recognized.categoryId`；`dateText/timeText` 从 `preview.dateMs ?? now` 用 dayjs 格式化（YYYY-MM-DD / HH:mm）；`dateSelected: !flags.dateNeedsConfirmation`；`note: preview.note`；`tags:[SMART_TAG]`；`projectId:null`；`feeText:""`。
- 分类缺省（`categoryId===null`）：先 `matchTransaction(rules, { type, amount: preview.amountCents ?? Number.MAX_SAFE_INTEGER, note: preview.note })`，命中且分类存在于 context、未归档、type 一致 → `categoryId=rule.categoryId`、`rule={ruleId:rule.id, categoryId}`、`categorySource='rule'`；否则走 `recommendTransaction`（见下）。
- 推荐调用：`baseAmount = preview.amountCents == null ? 0 : toBaseCents(preview.amountCents, resolveExchangeRate(preview.currency, rates))`（rate 解析无缓存时回退原金额：若 `resolveExchangeRate` 返回非 `RATE_SCALE` 之类？按 helper 结果直接 `toBaseCents`；缺汇率 helper 回退 RATE_SCALE 即原值）。`clock = preview.dateMs != null ? new Date(preview.dateMs) : now`；`today = dayjs(now).format('YYYY-MM-DD')`；`hour=clock.getHours(); weekday=clock.getDay()`；`allowedCategoryIds = context.categories.filter(c=>c.type===type && !c.archived).map(c=>c.id)`（context 已过滤归档，按 type 过滤即可）；`allowedAccountIds = new Set(context.accounts.map(a=>a.id))`；`fixed = { categoryId: 当前 categoryId（含规则/识别）, accountId: 当前 accountId, toAccountId: transfer? 当前 toAccountId }`；调用 `recommendTransaction(baseline, { type, amountBaseCents: baseAmount, currency: preview.currency, today, hour, weekday, fixed, allowed })`。
  - 若 `categoryId===null && result.categoryId!==null` → 填 `categoryId=result.categoryId`、`recommended.categoryId=result.categoryId`、`categorySource='suggestion'`（结果固定分类时不会进此分支）。
  - 若 `accountId===null && result.accountId!==null` → 填并记 `recommended.accountId`；若 `toAccountId===null && result.toAccountId!==null` → 填并记 `recommended.toAccountId`。
  - `categorySource`：保持识别的 `'nl'`（若识别保留）、规则 `'rule'`、推荐 `'suggestion'`、否则 null。
- `key = `${parseId}:${index}``、`clientTag = `natural-language:${parseId}:${index}``（index 为源 items 中的下标，含被丢弃条目也占下标以确保唯一）。

**阻塞项与保存**
- `reviewItemIssues(item)`：基于 `draft` 调用 `buildTransactionInput({ ...draft, exchangeRate: RATE_SCALE, clientTag: null })`；错误映射：`invalidAmount→amount_required`、`needCategory→category_required`、`needAccount→(type==='transfer' && !draft.toAccountId ? 'destination_required' : 'account_required')`、`sameAccount→same_transfer_account`、`invalidFee→invalid_fee`、`invalidDate→invalid_date`；若 `item.flags.dateNeedsConfirmation && !draft.dateSelected` 追加 `date_confirmation_required`。返回按固定顺序去重：`['date_confirmation_required','amount_required','category_required','destination_required','account_required','same_transfer_account','invalid_fee','invalid_date']` 过滤存在者。
- `buildReviewSave(items, rates)`：逐项先查阻塞（同上；如有错误返回 `{ok:false,key,error}`，error 为对应 `TransactionValidationError` 或 `date_confirmation_required`）；否则 `resolveExchangeRate(draft.currency, rates)` 调 `buildTransactionInput({ ...draft, exchangeRate, clientTag: item.clientTag })`；得到 `input`；`categorySource` 解析：
  - `draft.categoryId != null && item.recognized.categoryId === draft.categoryId → 'nl'`
  - 否则 `draft.categoryId != null && item.rule?.categoryId === draft.categoryId → 'rule'`
  - 否则 `draft.categoryId != null && item.recommended.categoryId === draft.categoryId → 'suggestion'`
  - 否则 `'manual'`（含 null）。
  最后 `input` 覆盖 `categorySource`、`clientTag`、`tags`（沿用 draft.tags，应含 `SMART_TAG`）。`outcome`：`nlOffered: item.recognized.categoryId !== null`；`nlAccepted: source==='nl'`；`suggestionOffered: item.recommended.categoryId !== null`；`suggestionAccepted: source==='suggestion'`；`ruleId: source==='rule' && item.rule ? item.rule.ruleId : null`。

- [ ] **Step 1: 写失败测试** `review-items.test.ts`（构造真实 `validate` 结果或 helper）：
  - 识别保留分类/账户带推断：`inferred.account` true；账户被 `account_confirmation_required` 清空 → null 且经推荐有值标 `recommended.accountId`（无推荐则 null）。
  - 模型缺分类 + note 命中规则 → 规则分类优先、`categorySource:'rule'`、`rule.ruleId` 记录、推荐不被标 recommended。
  - 缺分类/账户 + 基线推荐 → 填入并标 `recommended`、`categorySource:'suggestion'`；无基线 → 空。
  - `dateMs===null` → flags true、draft.dateSelected false；`dateMs` 存在 → false/true。
  - 固定分类时推荐账户条件化（用 Task 2 fixture）。
  - `key`/`clientTag` 唯一且含 parseId/index；含被丢弃 type:null 条目时 index 仍按原下标（如 items[0] type null、items[1] 有效 → key `${parseId}:1`）。
  - baseAmount 换算：PEN 条目 `rates {PEN:1.93}` 时推荐查询收到换算值（可用 mock baseline/推荐结果或测试所选 target）；`buildReviewSave` 的 `input.exchangeRate` 为 `1_930_000`。
  - `reviewItemIssues` 各缺项顺序与 transfer 缺 dest/same account；`buildReviewSave` 成功产出 inputs/outcomes（nl/rule/suggestion/manual 四种 source + 对应说明布尔），阻塞时 `ok:false` 带 key/error。
- [ ] **Step 2: 运行失败** `npx jest src/features/transactions/natural-language/__tests__/review-items.test.ts --runInBand` → FAIL。
- [ ] **Step 3: 实现** 两个新文件按上述；`index.ts` 导出 `TransactionFormDraft`。
- [ ] **Step 4: 运行通过** 同上 → PASS。
- [ ] **Step 5: 类型检查** `npm run typecheck`。

---

### Task 8: 批量写入 `createTransactions` + hook

**Files:**
- Modify: `src/features/transactions/repository.ts`
- Modify: `src/features/transactions/hooks.ts`
- Modify: `src/features/transactions/index.ts`
- Test: `src/features/transactions/__tests__/batch-repository.test.ts`

**Interfaces:**
```ts
export async function createTransactions(inputs: TxInput[]): Promise<string[]>;
export function useCreateTransactions(): UseMutationResult<string[], Error, TxInput[]>;
```
- `createTransactions([])` → `[]`（不开启事务）；先对全部输入 `normalize`（内部 helper），任一失败在 `withTransaction` 之前抛错；随后 `withTransaction` 内逐条插入（与 `createTransaction` 相同 values 与 `onConflictDoNothing({ target: transactions.clientTag })` 语义）；冲突时按 `clientTag` 查已有 id 返回；插入失败传播并回滚；返回与 inputs 对齐 ids。复用内部 `normalize`/插入逻辑避免复制。
- `useCreateTransactions`：`mutationFn: inputs => createTransactions(inputs)`；`onSuccess: (_ids, inputs) => { for (const input of inputs) runBudgetCheck(input); return invalidateTransactionData(qc); }`。其余与 `useCreateTransaction` 一致。

- [ ] **Step 1: 写失败测试** `batch-repository.test.ts`（参照 `accounts/__tests__/repository.test.ts` mock `@/db/client` 与 `withTransaction`）：
  - 任一 input 金额非法 → reject 且 `withTransaction` 未被调用。
  - 正常：`withTransaction` 调用一次；按输入顺序返回 inserted ids；每项 values 含正确 `dateKey/amountBaseCents/tags/clientTag/categorySource`。
  - 冲突：insert 返回空数组时按 `clientTag` select 到已有 id 并返回。
  - 插入抛错：`createTransactions` reject，后续项不执行（可断言 insert 调用次数）。
- [ ] **Step 2: 运行失败** `npx jest src/features/transactions/__tests__/batch-repository.test.ts --runInBand` → FAIL。
- [ ] **Step 3: 实现** 仓储函数 + hook + 导出（`TxInput` 已在 index 导出）。
- [ ] **Step 4: 运行通过** 同上 → PASS；`npm run typecheck`。

---

### Task 9: `TransactionForm` 嵌入式草稿模式（`initialDraft` / `onDraftChange` / 操作栏覆盖）

**Files:**
- Modify: `src/features/transactions/components/TransactionForm.tsx`
- Test: `src/features/transactions/__tests__/transaction-form-draft.test.tsx`（新建）

**Interfaces:**
- Consumes: `TransactionFormDraft`（Task 7）。
- Props 新增（全部可选，现有调用方不受影响）：
  ```ts
  initialDraft?: TransactionFormDraft;
  onDraftChange?: (draft: TransactionFormDraft) => void;
  actionLabel?: string;   // 覆盖底部按钮文案
  actionHint?: string;    // 覆盖无 reviewBlock 时的提示
  onAction?: () => void;  // 提供时底部按钮点击调用它，而非 handleSave（不校验、不 onSubmit、不 toast）
  ```
- 状态初始化与 `sessionKey` hydration 优先级：`initialDraft` > `initialValues`；字段映射：`type/amountText/feeText/accountId/toAccountId/categoryId/projectId/dateText/timeText/dateSelected/note/tags/currency`；`categoryOrigin` 初始取 `initialDraft?.categorySource ?? (旧逻辑)`。`initialDraft` 存在时 `initialValues` 可省略，所有 `initialValues?.` 访问必须安全。
- `onDraftChange`：用一个 `useEffect` 在各相关状态变化后构造当前快照（`categorySource` 取 `categoryOrigin`）并调用；首次 mount/hydration 后也调用一次。`Date` 状态变化（date/time pickers）包括在内。
- 操作栏：`FormActionBar` 的 `label = onAction ? (actionLabel ?? zh.common.save) : (旧公式)`；`hint = onAction ? (reviewBlock ?? actionHint) : (旧公式)`；`onPress = onAction ?? handleSave`；`disabled = onAction ? (typeTransition !== null || submitting === true) : (!canSave || typeTransition !== null)`；`pending = submitting`。

- [ ] **Step 1: 写失败测试** `transaction-form-draft.test.tsx`（mock 现有依赖，参照 `transaction-form-save.test.tsx`）:
  1. 传 `initialDraft`（amountText `"12+3"`、note、categoryId、categorySource `'nl'`、dateText/timeText、dateSelected true、tags [SMART_TAG]、currency `'PEN'`）渲染；`onDraftChange` 被调用且最近快照匹配这些原始值（尤其 `amountText === "12+3"`，不是 `"15.00"`）。
  2. 修改 note/切换类型 → `onDraftChange` 后续快照反映改动；卸载后重新挂载同一最新快照 → note/type 恢复。
  3. `onAction` 提供：`testID="transaction-save"` 文案为 `actionLabel`（如「完成，收起」），提示为 `actionHint`；即使金额为空（本来不可保存）点击也会调用 `onAction` 且不显示 toast、不调 `onSubmit`。
  4. 不传 `onAction` 时旧行为：`save()`/点击仍校验并调 `onSubmit`（现有 `transaction-form-save` 测试兜底）。
- [ ] **Step 2: 运行失败** `npx jest src/features/transactions/__tests__/transaction-form-draft.test.tsx --runInBand` → FAIL。
- [ ] **Step 3: 实现** 修改 `TransactionForm.tsx`；注意 hydration、respect `sessionKey` 重置（重置时优先 `initialDraft`），现有 `save()`/toast 路径不变。
- [ ] **Step 4: 运行通过** 新测试 + `npx jest src/features/transactions/__tests__/transaction-form-save.test.tsx src/features/transactions/__tests__/transaction-form-type-transition.test.tsx --runInBand` → PASS。
- [ ] **Step 5: 类型检查** `npm run typecheck`。

---

### Task 10: `ReviewScreen` 同屏折叠卡片审批 UI

**Files:**
- Create: `src/features/transactions/natural-language/review-screen.tsx`
- Modify: `src/features/transactions/natural-language/labels.json`（本 Task 先添加所需 keys）
- Test: `src/features/transactions/natural-language/__tests__/review-screen.test.tsx`

**Interfaces:**
```ts
export type ReviewSavePayload = { inputs: TxInput[]; outcomes: ReviewItemOutcome[] };
export type ReviewScreenHandle = {
  /** 关闭最上层：表单内打开的 picker/keypad → 收起展开卡片；返回是否已消费。 */
  closeTopLayer: () => boolean;
};
export type ReviewScreenProps = {
  text: string;
  initialItems: ReviewItem[];
  categoryNames: ReadonlyMap<string, string>;
  accountNames: ReadonlyMap<string, string>;
  rates: Readonly<Record<string, number>>;
  submitting: boolean;
  onModifyText: () => void;
  onManual: () => void;
  onSave: (payload: ReviewSavePayload) => void | Promise<void>;
};
export const ReviewScreen: ForwardRefExoticComponent<ReviewScreenProps & RefAttributes<ReviewScreenHandle>>;
```
**布局/交互（按已确认草图）**
- 顶部原文卡片 + 右侧「修改原文」按钮（`onModifyText`）；副文案 `copy.reviewHint`。
- `ScrollView` 卡片列表（`testID="review-list"`）：每个 `ReviewItem` 一张卡片 `testID={`review-item-${item.key}`}`，头部 Pressable `testID={`review-item-header-${item.key}`}`，`accessibilityRole="button"`、`accessibilityState={{ expanded: isExpanded }}`；头部内容：类型色图标（可用分类/转账类型图标或色块，沿用主题）、标题（`draft.note.trim() || categoryName || copy.untitledItem`）、金额（支出红/收入绿/转账蓝，`${sign}${formatCentsWithSymbol(draft 金额, draft.currency)}`；金额文本用 `evalMoneyExpr(draft.amountText)` 可解析时显示，否则显示 `--`）、次行（分类名或 `copy.categoryUnset` · 账户名 or `copy.accountUnset`，transfer 为 `转出 → 转入`；时间 `draft.dateText draft.timeText`，日期待确认时 `copy.datePending`）、标签（`inferred.account` 且账户未改→`copy.inferredTag`；推荐分类/账户未改→`copy.recommendedTag`；规则分类未改→`copy.ruleTag`）、若有阻塞 issue：边框 `colors.warning`/黄并显示 `issueCopy(issue)`（`missingAmount` 等）；右端箭头 `Icon name={isExpanded ? 'chevron-down' : 'chevron-up'}` 与删除按钮 `Icon name="trash-2"`，`testID={`review-item-remove-${item.key}`}`（点击 `showDialog(copy.removeTitle, copy.removeMessage, [cancel, {text: copy.removeConfirm, style:'destructive', onPress}])` 后移除条目；删除到 0 条显示 `testID="review-empty"` 空状态：`copy.emptyTitle`/`copy.emptyMessage` + 修改原文/手动记账按钮，不显示保存栏）。
- 头部点击：若 `expandedKey === item.key` → `setExpandedKey(null)`；否则 `setExpandedKey(item.key)`（一次只展开一笔；切换时旧草稿已在 state）。
- 展开区 `testID={`review-item-editor-${item.key}`}`（仅 `expandedKey===item.key` 渲染）：容器高度 `Math.min(640, Math.max(360, windowHeight - 220))`；内嵌 `TransactionForm`：
  - `mode="create"`、`prefillPolicy="explicit"`、`initialDraft={item.draft}`、`sessionKey={`review:${item.key}`}`、`clientTag={item.clientTag}`、`onDraftChange={draft => updateDraft(item.key, draft)}`、`actionLabel={copy.finishEditing}`、`actionHint={copy.draftOnlyHint}`、`onAction={collapse}`、`dateSelectionRequiredMessage={item.flags.dateNeedsConfirmation ? copy.datePendingHint : undefined}`、`onSubmit={async () => {}}`（不写库）、`ref` 保存当前表单 handle（用于 `closeTopLayer`；若表单内 `closeOverlaysIfAny()` 返回 true → 消费；否则若展开 → 收起并返回 true；否则 false）。`onDraftChange` 必须更新 `items` 中的 `draft`（保留 item 其他字段）。
- 底部固定栏（列表外，带底部安全区）：第一行 `共 N 笔`（`copy.totalPrefix`+N+`copy.totalUnit`）+ 按币种汇总支出（仅 expense，按 `draft.currency` 分组求和，用 `formatCentsWithSymbol(sum, currency)` 拼接 ` · ${copy.expenseTotalPrefix} ...`；无支出只显示共 N 笔）；有阻塞项时 warning 行 `还差 K 项待补全`（K = 阻塞条目数）；主按钮 `testID="review-save"` 文案 `${copy.save} ${items.length} ${copy.saveUnit}`，`disabled = submitting || items.length===0 || blockingCount>0`；点击时 `const built = buildReviewSave(items, rates); if (!built.ok) return; await onSave({ inputs: built.inputs, outcomes: built.outcomes })`。提交中禁用。
- `closeTopLayer` 如上；`handleBack` 供父级 `onBeforeDismiss` 使用。
- `labels.json` 新增 keys（值按设计文案）：`reviewHint`、`finishEditing`、`draftOnlyHint`、`untitledItem`、`categoryUnset`、`accountUnset`、`remove`、`removeTitle`、`removeMessage`、`removeConfirm`、`emptyTitle`、`emptyMessage`、`save`、`saveUnit`、`totalPrefix`、`totalUnit`、`expenseTotalPrefix`、`remainingPrefix`、`remainingSuffix`、`missingAmount`、`missingCategory`、`missingAccount`、`missingDestination`、`sameAccount`、`invalidFee`、`invalidDate`、`datePending`、`datePendingHint`、`inferredTag`（"推断"）、`recommendedTag`（"推荐"）、`ruleTag`（"规则"）、`directionCheck`（"请确认转账方向"）、`savedToastPrefix`（"已保存"）、`savedToastSuffix`（"笔"）。

- [ ] **Step 1: 写失败测试** `review-screen.test.tsx`（mock `@/components/dialog` 的 `showDialog`、`@/theme`、`@/components/Icon`、`TransactionForm` 为可调用的 stub：记录 props、渲染 `testID="mock-tx-form"` 与按钮触发 `onDraftChange`/`onAction`、ref 暴露 `closeOverlaysIfAny`）：
  1. 3 个条目渲染：标题/金额（`¥28.00`）/账户/日期；缺分类条目显示 `copy.missingCategory`、`accessibilityState.expanded=false` 且图标可查（可仅断言 testID 存在）。
  2. 点第 2 个头部 → 展开；`TransactionForm` 被传 `initialDraft === items[1].draft`、`prefillPolicy:"explicit"`、`mode:"create"`、`clientTag`、`actionLabel:copy.finishEditing`；第 1/3 不展开；点第 1 个头部 → 第 2 收起、第 1 展开（一次一笔）。
  3. 点已展开头部 → 收起；再次展开时 stub 的 `initialDraft` 为更新后的 draft（若通过 stub 触发 onDraftChange 更新 note，则列表标题随之更新，重开 retained）。
  4. 点 `onAction`（stub 提供按钮）→ 收起（不调用 onSave）。
  5. 阻塞存在时 `review-save` disabled + `还差 1 项待补全`；stub 触发 `onDraftChange` 补上 categoryId → 按钮启用；点击 save 调 `onSave` 且 payload.inputs/outcomes 长度一致。
  6. 点击删除按钮 → `showDialog` 被调用；确认 onPress → 条目移除；删除最后一条 → 显示 `review-empty`、无保存按钮；修改原文/手动回调被调用。
  7. `closeTopLayer`：展开时调用返回 true 并收起；stub 的 `closeOverlaysIfAny` 返回 true 时优先返回 true 不收起；未展开无 overlay 返回 false。
  8. 日期待确认条目展开时 `dateSelectionRequiredMessage === copy.datePendingHint`。
  9. 转账条目显示 `转出 → 转入` 与金额蓝色（可断言文本）。
- [ ] **Step 2: 运行失败** `npx jest src/features/transactions/natural-language/__tests__/review-screen.test.tsx --runInBand` → FAIL。
- [ ] **Step 3: 实现** `review-screen.tsx` + labels keys；注意使用 `useSafeAreaInsets`、`useWindowDimensions`、`SecondarySheet` 内滚动嵌套 `nestedScrollEnabled`；保留现有 theme/motion 语汇。
- [ ] **Step 4: 运行通过** 同上 → PASS。
- [ ] **Step 5: 类型检查** `npm run typecheck`。

---

### Task 11: `app/natural-language-transaction.tsx` 接入新流程 + 文案收尾

**Files:**
- Modify: `app/natural-language-transaction.tsx`
- Modify: `src/features/transactions/natural-language/labels.json`（placeholder/hint/examples/clarify/清理旧 keys）
- Rewrite: `src/features/transactions/natural-language/__tests__/preview-route.test.tsx`

**Interfaces:**
- Phase 改为 `{kind:"input"} | {kind:"parsing"; text} | {kind:"clarify"; text} | {kind:"failure"; text; failure} | {kind:"review"; text; items: ReviewItem[]}`；`MAX_CHARACTERS = 500`（与 `requests.ts` 常量一致，最好 import `MAX_INPUT_CHARACTERS`）。
- Parse 流程：
  ```ts
  const parseId = newId();
  const snapshot = await loadNaturalLanguageContext();
  const [result, baseline, rules] = await Promise.all([
    parseTransactionText(trimmed, snapshot.context, { signal }),
    ensureBaseline(),
    listRules(),
  ]);
  // abort checks...
  const items = buildReviewItems({ items: result.items, context: snapshot.context, baseline, rules, parseId, now: new Date(), rates: getRatesSync().rates });
  if (items.length === 0) setPhase({ kind: "clarify", text: trimmed });
  else setPhase({ kind: "review", text: trimmed, items });
  ```
  在 `NaturalLanguageEntry` 里 `const createMany = useCreateTransactions();`；`const reviewRef = useRef<ReviewScreenHandle>(null);`
  - `onSave = async (payload) => { await createMany.mutateAsync(payload.inputs); for (const o of payload.outcomes) { void recordCategoryOutcome({ suggestionOffered:o.suggestionOffered, suggestionAccepted:o.suggestionAccepted, nlOffered:o.nlOffered, nlAccepted:o.nlAccepted }); if (o.ruleId) void touchRuleMatch(o.ruleId); } showToast(`${copy.savedToastPrefix} ${payload.inputs.length} ${copy.savedToastSuffix}`); exit(); }`（`recordCategoryOutcome`/`touchRuleMatch` import 自 `@/features/rules`；`showToast` 自 `@/components/dialog`；`getRatesSync` 自 `@/features/currency`）。
  - 渲染 `review` phase：`<SecondarySheetScreen title={copy.title} onBeforeDismiss={() => !reviewRef.current?.closeTopLayer()} onDismiss={exit} initialScrimOpacity={...}><ReviewScreen ref={reviewRef} text={phase.text} initialItems={phase.items} categoryNames={new Map(snapshot.context.categories...)} accountNames=... rates={getRatesSync().rates} submitting={createMany.isPending} onModifyText={edit} onManual={manual} onSave={onSave} /></SecondarySheetScreen>`。`categoryNames/accountNames` 可由当前 `loadNaturalLanguageContext` 结果构造（存于 review phase 或 state）；最简单创建 `names` 通过 review items 中 ids 从 host context state 留存；在 review phase 状态内一并保存 `categoryNames/accountNames`（Map），或 parse 时保存 context snapshot in state。注意 `edit` 保留原文，退回 input。
  - 其他 phases 保持现有 `input/parsing/clarify/failure` 结构与 `SecondarySheetScreen`、launcher scrim、abort、edit/manual/retry；`BeforeDismiss` 旧 preview 逻辑移除；`NaturalLanguagePreviewValues` import 移除。
  - `labels.json`：`placeholder` "例如：午饭 28，打车 15，昨天买书 40"；`hint` "可一次说多笔，用逗号或句号隔开；识别后进入确认清单，可逐笔展开修改。"；`examples` ["昨天打车 36 块","午饭 28，打车 15","收到退款 72 元"]；`clarify` "没有识别到可以记账的交易。请补充金额和用途，或直接手动记账。"；删除未再使用的 `review`/`reviewPredictedAccount`/`dateReview`（确保无引用后）。
- 测试 `preview-route.test.tsx` 重写：
  - mock `expo-router`、`Icon`、`theme`、`SecondarySheetScreen`（保持 props 记录）、`ReviewScreen`（记录 props 并渲染最小内容，如 `<Text>{props.initialItems.length}</Text>`）、`TransactionForm` 不再直接 mocking（ReviewScreen mock 取代）、`useCreateTransactions`（`mutateAsync` jest.fn）、`loadNaturalLanguageContext`、`parseTransactionText`、`ensureBaseline`、`listRules`、`getRatesSync`、`@/features/rules` 的 `recordCategoryOutcome`/`touchRuleMatch`、`@/features/rules` listRules、`@/lib/id`、`@/components/dialog` `showToast`。
  - 用例：输入一句话 → parse 一次 → 调用 `ReviewScreen` props `initialItems.length===N`（用真实 `buildReviewItems` 全链路或 mock? 若真实 builder 需要 context/baseline/rules；mock `ensureBaseline` 返回空 baseline v4，`listRules` []，context 有对应 categories/accounts；验证 item count 与 `clientTag`）；空 `result.items` → clarify copy 显示；`parseTransactionText` 抛 `ParseError('rate_limited')` → failure copy + 重试成功进入 review；修改原文保留 draft 文本；`launcher` scrim；`ReviewScreen` 的 `onModifyText`/`onManual` 调用（可调用 recorded props）；`onSave(payload)` → `useCreateTransactions.mock.calls[0].mutateAsync` 收到 inputs、`recordCategoryOutcome` 按 outcomes 调用、`showToast`、`exit`（router back/exitApp mock）；`dateRequired` 等由 ReviewScreen/builder 测试覆盖；`onBeforeDismiss` 逻辑：ReviewScreen mock 触发 ref? 可间接测试 `reviewRef` 方法（把 ref 方法挂在 mock 组件 useImperativeHandle? 可选）。
  - 保留 launcher 边界：`mockSource='launcher'` → sheet props `initialScrimOpacity: 0.38`。

- [ ] **Step 1: 写失败测试** 重写 `preview-route.test.tsx` 如上述（先写预期失败）。
- [ ] **Step 2: 运行失败** `npx jest src/features/transactions/natural-language/__tests__/preview-route.test.tsx --runInBand` → FAIL。
- [ ] **Step 3: 实现** 重写 `app/natural-language-transaction.tsx` 与 `labels.json`；运行中可把 `review` 渲染先写完整；注意 `phase` 状态类型、`edit`/`manual`/`exit`/abort/cleanup。
- [ ] **Step 4: 运行通过** 同上 → PASS。
- [ ] **Step 5: 类型检查** `npm run typecheck`。

---

### Task 12: 清理旧路径与全量验收

**Files:**
- Delete: `src/features/transactions/natural-language/preview-values.ts`
- Delete: `src/features/transactions/natural-language/__tests__/preview-values.test.ts`
- Modify: `src/features/transactions/natural-language/__tests__/application-context.test.ts`（移除对 `naturalLanguagePreviewValues` 的依赖/迁移到 review-items 覆盖）
- Modify: 清理 `labels.json` 旧 keys、旧 imports、`suggestions/index.ts` 未用导出（若 Task 2 保留的旧 `score*` 已无引用则删除）
- 检查所有 `@/features/suggestions` mocks 更新。

- [ ] **Step 1: 删除死代码并修引用**：`rg "preview-values|naturalLanguagePreviewValues" src app` 为 0（除已删除文件）；`rg "useCategorySuggestion|useAccountSuggestion|pickAutoSelectId|pickAutoSelectTransferPair" src app` 为 0（或确认保留的内部使用仅 `pickAutoSelect*` 还用于 `pickAutoSelect` 测试）；`rg "scoreCategories|scoreAccounts|scoreTransferPairs" src app` 为 0（若已删除）。
- [ ] **Step 2: 全量测试** `npm test -- --runInBand`（或 `npm test`）→ 全部 PASS；如存在与本次无关的既有失败，逐条记录并对照 `git stash`/基线确认，不扩大改动。
- [ ] **Step 3: 类型检查** `npm run typecheck` → PASS。
- [ ] **Step 4: 手动验收清单复核**（读 `docs/superpowers/specs/2026-12-30-natural-language-multi-review-design.md` 第 7 节手测清单；本次无设备连接，不能跑的项在执行记录中明确写「待真机/设备回测」，不得声称已验证）。
- [ ] **Step 5: 报告**：总结改动、测试命令结果、任何计划偏离/风险、Review Focus 5 项的对应测试路径；不提交 git、不发版。

---

## 自检（写作计划时的核对）

- Spec 覆盖：账户语义匹配（Task 5/6）、多笔识别契约（Task 6）、审批条目与规则/推荐/保存（Task 7）、草稿模式与审批 UI（Task 9/10）、屏幕接线与批量保存统计（Task 8/11）、默认推荐升级含类型预测/币种/时段/兜底（Task 1–4）、清理与测试（Task 12）。未覆盖的 spec 细节：真机手测与设备回测按 spec 第 9 节留待后续。
- 步骤粒度：每步一个可验证动作；实现步骤只给签名/行为/测试断言，不贴整段实现代码。
- 类型一致性：`TransactionFormDraft`（Task 7→9/10）、`ReviewItem`/`ReviewSaveBuild`（Task 7→10/11）、`TransactionSuggestion`/`useTransactionSuggestion`（Task 2→3→4/7）、`DecodedTransactionItem`/`NaturalLanguageParsedItem`（Task 6→7）、`createTransactions`（Task 8→11）在各 Task Interfaces 对齐。
- Review Focus 对应测试：第 1 项→Task 6 `parser.test` 混合上下文/quote 回退；第 2 项→Task 6 `field-contract.test` 畸形/上限 + `parser.test` 截断/空；第 3 项→Task 9 草稿恢复 + Task 10 ReviewScreen 切换/收起/删除/closeTopLayer；第 4 项→Task 8 batch-repository + Task 7 `buildReviewSave` exchangeRate；第 5 项→Task 2 allowed/无历史 + Task 4 手选不被迟到建议覆盖/typeLocked + Task 7 归档过滤。
- 计划长度按 spec 比例检查：主要是接口与测试断言，未展开实现代码体。
