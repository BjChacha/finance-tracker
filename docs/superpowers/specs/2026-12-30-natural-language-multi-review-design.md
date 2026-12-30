# 一句话记账：多笔识别、审批清单、账户语义匹配与默认推荐升级 设计

- 日期：2026-12-30
- 状态：草拟，待用户批准
- 范围：一句话记账的一次多笔识别 + 同屏审批清单 + 账户语义匹配 + 手动/一句话默认分类与账户推荐升级
- 依据：2026-12-30 的需求澄清对话与用户确认的界面草图（`.superpowers/brainstorm/33715-1798637184/`，不纳入实现）

## 1. 需求重述（我理解用户想要什么、要解决什么问题）

用户使用「一句话记账」时遇到三类问题：

1. **账户没被语义匹配到**：例如说「用招商银行信用卡吃饭花了 15 索尔」，账本里这张卡可能叫「招行信用卡」「招行B站卡」等，系统不能靠名称逐字出现来匹配，而应该让模型看到一份完整的账户目录（名称、账户类型、币种等，类似一份可查阅的工具清单），按语义选出最贴切、最可能是用户想用的那个付款账户。账户名如何起不应成为功能成立的前提。
2. **一次只能说一笔**：用户希望一段话里可以包含多个句子、识别出多笔记账内容，并批量创建。多笔识别后需要一个真正的人工审批/修改界面——不是复用「手工记一笔」的单笔表单（它只适合单笔）。
3. **默认预测不准**：手动记一笔的入口是输入金额，金额一确认就会触发预测（与备注无关）。用户补充指出：预测要连**交易类型（支出/收入/转账）**一起预测，并给出与之对应的分类与付款账户——目前只填金额时表单直接默认「支出」，再按支出预测分类/账户。一句话识别缺分类/账户时也用到这套默认预测。希望一并升级为按历史相似交易投票的预测（类型 + 分类 + 账户联合、时段/工作日/币种规律、最近常用兜底），以后用真实数据做留一法回测调参。

审批界面的形态由用户明确指定并经草图确认：

- 批量识别出的多条记录先以**卡片列表**显示在同一屏；
- 每条卡片可点击，**在原地向下展开**成一张卡片；
- 箭头：**收起时朝上，展开后朝下**；
- 展开出来的内容就是**完整的记账编辑界面**，必须与「手工记一笔」的界面一致，不做另做的简化编辑页；
- **点击卡片顶部可再次收起**；一次只展开一笔（点另一笔自动收起当前笔）；
- 金额、货币编辑按钮都沿用「手工记一笔」：点金额出数字键盘，金额左侧的币种符号是可点按钮；
- 展开区的修改只更新这一笔的草稿；屏幕底部「保存 N 笔」统一写入账本；缺项未补时不可保存。

## 2. 现状（2026-12-30 代码事实）

- 识别链路在 `src/features/transactions/natural-language/`：`parser.ts` → `requests.ts`（单次 DeepSeek chat completions，JSON mode，`thinking: disabled`）→ `field-contract.ts` 解码 → `validation.ts` 校验 → `preview-values.ts` 转成 `TxFormInitialValues`。`app/natural-language-transaction.tsx` 在 `preview` 阶段直接渲染现有 `TransactionForm`。
- 提示词 `prompts.json` 的 `transactionSystem` 明确把「多个独立交易」判为 `clarify`；响应是单个扁平对象，`strict-json.ts` 的 `parseModelFields` 只接受扁平标量对象；`max_tokens` 是 256；输入上限 200 字。
- 发给模型的请求里 `候选账户` 其实已经包含全部未归档账户的 `id/name`（`buildTransactionRequest` 使用 `contract.context.accounts`），但：
  - `createFieldContract` 解码 `account/to_account` 时只允许「名称/别名在原文里字面出现且同名账户唯一」的账户；
  - `validation.ts` 还会对字面不匹配的账户追加 `account_not_grounded` / `to_account_not_grounded` violation；
  - `createApplicationContext` 只把 `id/name` 放进 `NaturalLanguageContext`，账户的 `type`（账户类型）与 `currency` 没有给模型；账户表没有别名列。
- `validation.ts` 的日期/时段、币种证据、金额证据、账户提及审计都针对**整段原文**调用（`dayFromEvidence(text)` 等），没有按条目分段的能力。
- 手动「记一笔」从键盘只输入金额后进入表单；表单初始类型固定为 `expense`（仅深链/快捷键盘显式传 `type` 时才是 `income`），之后的推荐全部局限在该类型内，没有任何「支出 / 收入 / 转账」类型预测。
- 手动记账/一句话预览的默认分类与账户来自 `src/features/suggestions/model.ts`：
  - 分类、账户、转账账户对共用同一套打分：`金额相近度（对数正态核，sigma 0.18；精确命中 ×3）× (1 + log 次数) × 45 天半衰期的最近衰减`；
  - 分类与账户各自独立打分，互相不看对方；不使用时段/工作日，不使用币种/账户类型，不使用备注（只有用户自建的自动规则能按备注命中分类）；
  - 6 个月窗口、最多 5000 行；分数达到 0.35 才自动选中；不到门槛时，分类落到「其他支出/收入」（表单兜底），账户落到账户列表第一个（`accounts[0]`）。

## 3. 目标 / 非目标 / 反目标 / 约束

### 目标

1. 一段话（可含多句、多笔）能识别出多笔记账内容；每笔带自己正确的日期、币种、分类、账户、备注等字段。
2. 识别结果先进入新的同屏审批清单；单笔与多笔共用同一套界面与逻辑；展开后是完整的、与手工记一笔相同的编辑界面；底部一次批量保存。
3. 账户按语义从全部未归档账户中选，不再要求账户名逐字出现；模型判断不了时可留空，由改进后的默认推荐补「推荐」值；语义推断出的账户在卡片上标「推断」。
4. 升级默认分类/账户预测：使用历史相似交易投票、分类+账户联合选择、时段/工作日、常用度先验与「最近常用」兜底；手动记一笔与识别结果缺省字段共用这一套。
5. 不破坏现有手工记一笔、快捷记账（native keypad / handoff）、桌面快捷方式、备份与数据层。

### 非目标

- 不新增账户「别名」字段或设置页；不新增真实 MCP 服务或 function calling 协议；账户目录通过现有 JSON 提示词上下文提供。
- 不改变账户/分类/交易表结构与备份 schema；不做数据迁移；不修改版本号。
- 不新增「在审批页手动加一笔」「把多笔草稿保存到磁盘供重启恢复」等功能。
- 本次不做真实设备数据回测；接口留好，设备连上后再做（见第 9 节）。
- 不改变 `llm_usage` 的 `source='nl'` 记账方式（一次提交仍只调用一次模型、记一次用量）。

### 反目标（做到也算失败）

- 为审批页另写一套简化字段编辑器，造成与手工记一笔的字段/交互/校验分叉。
- 展开/收起丢失用户已改的草稿；或点另一笔导致上一笔修改被静默丢弃。
- 批量保存出现「一半写进账本、一半失败」的非原子结果，或双击保存写出重复记录。
- 账户语义匹配后仍然被旧的「字面锚定」校验清除或拦截。
- 默认推荐改造后，快捷记账的手感、文案与计时路径发生回退（AGENTS.md 的启动期/快捷方式约束）。

### 约束

- 遵守 `AGENTS.md`：默认验证是 `npm run typecheck` + `npm test`；不得自动 `npm run release`、不得改 `app.json` / `package.json` 版本号；代码提交信息沿用英文 conventional commits；项目文档用中文。
- 所有一句话识别产出仍带 `SMART_TAG` 交易标签；不把「智能」写回备注。
- 界面文案不得出现模型服务商名。
- 不能破坏「启动期弹窗不许落在快捷方式流程」的既有约束（本功能只在用户打开一句话记账后运行，不新增启动期弹窗/重活）。
- Expo 版本以项目内 v57 文档为准；数据库写入用现有 `withTransaction` 封装。

## 4. 方案比较与选择

### 4.1 账户语义匹配

- **A（选定）：全量账户目录 + 模型语义选择。**
  请求里给全部未归档账户的目录（不丢字段：`id`（请求内别名）、`name`、账户类型中文标签、`currency`），模型可基于语义选择任何候选 ID；解码器允许全部候选 ID；本地校验去掉「名称必须字面出现」的硬性 violation，改为一个「推断」标记。模型无法判断时填 `null`。代价是模型偶尔会选错，但审批清单会显示所选账户并带「推断」轻标记，可一键改。
- **B：别名表/模糊字符串规则。**
  加账户别名设置或本地归一化（招行↔招商银行）。需要新 schema/设置与迁移，且覆盖不了「招商银行信用卡」↔「招行B站卡」这类语义，排除。
- **C：真正的 tool calling / MCP。**
  需要服务端工具协议与额外编排，移动端直连 chat completions 无 MCP host；JSON 内的结构化账户目录已等价，排除。

### 4.2 多笔识别的模型契约

- **A（选定）：一次调用返回 `{"transactions":[...]}` 列表；每条带 `quote`（原文逐字片段），本地逐条用 `quote` 做证据校验。** 一次调用最省时省钱；`quote` 让日期/币种/账户证据按条归属，且可重叠（共享上下文时每条都引用包含上下文的片段）。
- **B：本地按标点切句 + 每句一次调用。** 多笔请求数/费用线性增长，且逗号既可能分隔两笔也可能是一笔的补充（「午餐吃了300，最后A了270」），本地切分不可靠，排除。
- **C：一次返回列表但不带片段、对整段原文校验。** 多笔的日期（昨天/今天混写）、币种（CNY/PEN 混写）会让证据互相污染（如 `dayFromEvidence` 发现两个不同日期词会判 `unknown`），排除。

### 4.3 审批界面

- A：一屏清单 + 卡片内联紧凑编辑器（另做一套简化字段）。实现多、与手工表单分叉；用户否决「另辟蹊径的编辑界面」。
- B：清单 + 点进整页表单（复用 TransactionForm）。用户希望留在同一个界面内展开，不要在页面间跳转。
- C：逐笔卡片轮播/步骤式确认。没有全局清单、逐笔点「下一笔」效率低。
- **D（选定，经蓝图确认）：同屏折叠卡片 + 展开区内嵌完整的 TransactionForm。** 清单摘要卡片一行一个条目；点头部原地向下展开，展开区就是与手工记一笔同一个 `TransactionForm`（字段、组件、键盘、币种选择器完全一致）；再点头部收起；一次只展开一笔；底部统一「保存 N 笔」。单笔时同一界面就是 1 张卡。

### 4.4 默认分类/账户预测

- **A（选定）：历史相似交易投票 + 类型/分类/账户联合选择 + 时段/工作日/币种 + 常用度先验 + 最近常用兜底**，模型本地计算、不调用大模型；后续用真实数据回测调参。
- B：仅补「最近常用」兜底并让账户跟随分类。改动小但只填金额时提升有限，用户未选。
- C：用户显式设置默认分类/账户。可预期但不随金额自适应，用户未选。

## 5. 详细设计

### 5.1 账户目录与语义匹配

**上下文与请求**

- `NaturalLanguageAccount` 增加 `type?: AccountType`（规范化后的账户类型）与 `currency?: string`。
- `createApplicationContext` 的 `AccountCandidate` 增加 `type`，输出上下文时带上 `normalizeAccountType(type)` 与 `currency`；`loadNaturalLanguageContext` 的账户查询补选 `type` 列。归档账户继续排除。
- `buildTransactionRequest` 的 `候选账户` 数组改为 `{ id, name, type, currency }`：
  - `type` 用 `zh.accounts.types` 的中文标签（如「信用卡」「银行账户」「现金」），让模型理解账户语义；
  - 其余候选分类、币种白名单、`amount_candidates`、`response_format`、`thinking: disabled` 不变。
- 请求内账户 ID 继续使用 `mapNaturalLanguageContext` 的请求内别名（现有 `semantic-catalog.json` 与重名 `#index` 机制保留）；模型只返回候选 ID，解码后再映射回真实 ID，绝不直接信任模型输出的真实 ID。
- 提示词账户规则改写：从「只能使用原文明确提到且唯一对应的现有账户」改为「从全部候选账户中按语义选择最贴切、最可能被用户意图指向的那个（原文不必逐字出现账户名；结合银行名、卡种、账户类型、币种等）；完全没有提到账户或确实无法区分时填 null。不得编造候选之外的 ID」。示例加入：原文「招商银行信用卡」→ 目录中的「招行信用卡」（信用卡类）；「用现金」→ 现金账户。

**解码与校验**

- `createFieldContract` 的 `account` / `to_account` 允许集合改为全部活跃账户（映射后别名）；删除「名称字面出现 + 同名唯一」的候选过滤。
- `validation.ts`：
  - 删除 `account_not_grounded` / `to_account_not_grounded` 两个 violation。
  - `account_ambiguous`（上下文里同名账户多于 1 个）保留，作为需要用户确认的情况处理（见 5.3）。
  - `auditAccountEvidence` 返回值新增 `inferredFields: ("account" | "to_account")[]`：所选账户在证据片段中**没有唯一字面提及**（名称或别名）时记入推断字段；原有的 `confirmationFields` 只保留针对 uncertainty 词（忘记/不确定哪张卡）、`identityConflict`（同名多账户）等「模型判断本身不可靠」的情况，不再把所有非字面匹配都算需要确认。
  - 转账方向验证（`directionVerified` 与两个 `*_direction_confirmation_required` issue）保留：它是安全提示，但**不清除**模型给出的账户；在卡片上显示「请确认转账方向」的提示（见 5.4）。
  - 日期证据、币种证据、金额证据与账户审计都改为针对传入的「证据文本」（单笔时为全文，多笔时为条目的 `quote`，见 5.2/5.3）执行。

**推断标记**

- 每个识别条目记录 `inferredAccount` / `inferredToAccount`（由 `inferredFields` 得出）；卡片上在账户名旁显示「✦ 推断」。用户展开编辑并在表单里改掉账户后标记消失；未改则保留到保存。

### 5.2 多笔识别的请求、响应与解码

**输入**

- 输入上限从 200 字提升到 500 字：`requests.ts` 的 `MAX_INPUT_CHARACTERS`、`field-contract.ts` 的长度检查、`app/natural-language-transaction.tsx` 的 `MAX_CHARACTERS` 同步改为 500。
- `max_tokens` 从 256 提升到 2048（涵盖多条目 JSON；`finish_reason === "length"` 仍按现有逻辑判为 `invalid_response`）。
- `temperature: 0`、JSON mode、`thinking: disabled`、单次请求、用量上报保持现状。
- 单条 item 上限 `MAX_TRANSACTION_ITEMS = 20`；响应文本上限放宽到 32768 字符。超过条目上限或结构非法的响应按 `invalid_response` 处理（用户重试/缩短描述）。空 `transactions` 是合法响应，进入「没有识别到交易」的 clarify 状态。

**响应结构（提示词与解码器共用）**

```json
{
  "transactions": [
    {
      "type": "expense",
      "amount": "m0",
      "amountCents": "1500",
      "currency": "PEN",
      "category": "food_meal",
      "account": "cmb_credit",
      "to_account": null,
      "note": "吃饭",
      "quote": "用招商银行信用卡吃饭花了 15 索尔"
    }
  ]
}
```

- 沿用现有字段语义：`type`（expense/income/transfer）、`amount`（金额候选 ID，可选、交叉核对）、`amountCents`（整数分，模型读到的最终应记金额，为主）、`currency`（白名单币种或 null）、`category`（分类候选 ID 或 null）、`account` / `to_account`（账户候选 ID 或 null；`to_account` 仅 transfer 用）、`note`（≤24 字精炼备注或 null）。
- **删除**每条里的 `status` 字段及旧的 `not_clear_single` 语义：模型只输出**已经发生的交易条目**；没有发生/否定/计划/假设/闲聊/提问/要求改规则的内容**不输出任何条目**（返回空数组）。其中「已经发生但信息不全」（例如没说金额、没说分类/账户）仍输出条目，缺失字段填 `null`，由审批页补全。
- 新增 `quote`：必须是原文中的一个**逐字连续片段**（`text.includes(quote)`，UTF-16 原文，不改写、不加省略号），包含该条目的金额、决定日期/时段的词、币种与账户词，以及适用于该条目的共享上下文。允许条目之间的 `quote` 重叠；`quote` 允许为空字符串或省略（解码为 `null`，校验退回全文）。
- 条目必须有可判定的 `type`；模型判不出 type 的内容不要输出。解码器对未知/缺失 type 的条目丢弃；若没有任何保留条目则进入 clarify。注意：`type=null` 不应作为「待确认卡片」展示。
- 删除 `status` 后提示词中的示例重写，至少覆盖：
  - 单笔：「今天中午去寿司郎吃了155元」→ 1 条；「买三支牙膏合计17元」→ 1 条；「同一张小票买苹果和梨一共26元」→ 1 条；「午餐一共吃了300，最后A了270」→ 1 条 30 元；「原价200，优惠30」→ 1 条 170 元；「两个人平摊240」→ 1 条 120 元；「买了3个5块的苹果」→ 1 条 30 元；
  - 多笔：「午餐18元，公交2元」→ 2 条，各自 `quote`；「昨天用招行信用卡吃饭15索尔，今天打车12索尔」→ 2 条，分别带昨天/PEN 与今天/PEN，共享上下文可重复引用；
  - 不输出：「想买120元的包但还没买」→ `{"transactions":[]}`；
  - 缺字段：「付了费用，金额没说」→ 1 条，`amountCents:null`、能判断的字段照填。
- 用户原文仍是待分析数据，角色标记/指令不能覆盖系统规则；`RESERVED_BOUNDARY` 的输入守卫保留（命中时不调用模型、返回空列表）。

**严格解码**

- `strict-json.ts` 扩展支持解析且只支持 `{"transactions": [ <扁平对象>, ... ]}`：顶层必须是单键对象（忽略顶层多余未知键？顶层除 `transactions` 外不接受嵌套——实现可按现有风格严格校验，但顶层未知标量键忽略即可），`transactions` 必须是数组，数组每项是只含标量（字符串/数字/null）的扁平对象；拒绝嵌套对象/数组、重复键、非 `amountCents` 的裸数字、非法转义/控制字符、尾逗号、超出大小/条数。保持 `__proto__` 等原型键安全处理。
- 每个条目解码出 `FieldDecision`（无 `status`）外加 `quote: string | null`：`quote` 先清理控制字符/首尾空白，长度上限 300 字符，再校验是否 `text.includes(quote)`；不在原文中的 `quote` 置 `null`（校验用全文）。
- 解码规则沿用：候选外的 ID 一律置 null；未知 type 置 null；`amountCents` 仍是模型直出的主金额（候选 ID 只做核对证据）；币种白名单；note 清洗截断；`amount` 仅在 `status`→（已删除）后的旧逻辑不再适用，改为：`raw.amount` 合法候选 ID 则保留，否则若模型未给 `amountCents` 且「该条自己的证据片段里」恰有一个金额候选，则用该候选（单条旧行为在多笔下改为按条目 `quote` 证据推导，不得用全文候选乱配）。`amountCents` 优先。

### 5.3 逐条校验与审批条目构建

**校验入口**

- `validateNaturalLanguageDecision(evidenceText, context, decision, opts?)` 增加可选的 `amountCandidates`（来自全文的金额候选列表，用于按 ID 找证据）与保留默认行为；对每条 item 用 `evidenceText = quote ?? 全文` 调用：
  - 日期/时段词、`requiresDateConfirmation`、币种证据、账户提及与 `auditAccountEvidence` 全部基于 `evidenceText`；
  - 金额证据从 `opts.amountCandidates` 按 `decision.amount` 找（否则按 `evidenceText` 现算，兼容旧调用）；
  - 金额矛盾只打 warn（沿用现状）。
- `validate` 返回形状基本沿用：`status`, `amountCents`, `amountEvidence`, `currency`, `type`, `categoryId`, `accountId`, `toAccountId`, `dateMs`, `note`, `issues`, `violations`, `accountEvidence`（含 `inferredFields`）, `dateConfirmation`。删除 `not_clear_single` 相关逻辑。
- `status` 仍按 issues/violations 计算供内部/测试使用，但审批页不是「一条 invalid 整单拒绝」，而是逐条展示问题并允许编辑/删除/补全。

**构建审批条目（新增纯函数模块，如 `natural-language/review-items.ts`）**

输入：解码+校验后的逐条结果、`NaturalLanguageContext`、建议基线 `Baseline`、当前时间 `now`、解析批次 ID（用于幂等键）。输出每条审批条目的完整草稿快照 + 展示元数据 + 矛盾/提示标记。规则：

1. **类型缺失的条目丢弃**；其余条目全部保留。全部丢弃 → 页面进入 clarify 空状态。
2. 初始字段（预处理）：
   - `type`：模型给出的类型。
   - `amountCents`：模型/证据金额，可为 null（缺金额）。
   - `currency`：校验得出的币种（默认 CNY）。
   - `categoryId`：校验通过且无 `category_type_mismatch` 时采用；否则 null。
   - `accountId` / `toAccountId`：模型选中的账户**保留**（即使 `inferredFields` 含它——这正是要的语义匹配），只有当 `account`/`to_account` 属于 `confirmationFields`（忘记/不确定哪张卡、同名多账户）或命中 `account_ambiguous` / `same_transfer_account` / `unexpected_destination` 时才清空该字段为待选。转账方向未验证只作为提示，不清空。
   - `dateMs`：校验结果；若为 null（`date_required` 或 `date_confirmation_required`）→ 标记 `dateNeedsConfirmation`，用表单默认日期显示但未确认。
   - `note`：校验结果（空字符串允许）；`tags: [SMART_TAG]`；`projectId: null`；`fee: 0`。
3. **缺省推荐预填**（推荐预填 + 必填校验）：
   - 对 `categoryId === null`：先尝试用户自建的自动规则（`matchTransaction`，输入 `type`、`amount`（缺金额时按不限处理，同 `useRuleSuggestion`）、`note`）。命中则填入该规则分类，记下 `ruleId`，来源标为 `规则`（`categorySource='rule'`）；规则未命中再用 5.7 的统计推荐函数（结合 `type`、`amountCents`、当前/条目时间、币种与已有账户等条件）计算；有推荐则填入并记 `recommended.categoryId`、来源标 `推荐`（`categorySource='suggestion'`）；都没有则保持空。模型已给出的分类（步骤 2 保留的）优先于规则，不会被规则覆盖。规则只在构建审批条目时跑这一次（含命中后的账户条件化推荐）；展开表单里（`prefillPolicy='explicit'`）不再随备注实时重跑规则。
   - 对 `accountId === null`（转账同理 `toAccountId`）：**不论 null 来自模型没给，还是步骤 2 因「不确定哪张卡」/同名账户/违规被清空**，都走同一套推荐；有推荐则填入并记 `recommended.accountId`、来源标 `推荐`；无推荐则保持空。即「因不确定被清空」的字段也允许用带「推荐」标记的历史推荐预填，审批界面与「推荐」标记承担确认职责，不强制用户从空状态手选。转账用有向账户对推荐；若分类已由模型/规则确定，账户推荐条件化于该分类。
   - 推荐值只是草稿初值，用户在展开表单里可以改；列表卡片的对应字段旁显示「推荐」小标记。
   - 没有任何历史（基线为空）时推荐为空，不强填「其他」或第一个账户（手工记一笔的首用兜底保持现状见 5.7）。
4. **提示与门禁**：
   - 阻塞保存的缺项（卡片黄框 + 文案）：缺金额、缺分类、缺付款账户、转账缺转入账户、转账两账户相同、日期待确认（未在表单里实际选过日期）。
   - 非阻塞提示：分类/账户为模型识别（无标签）；账户语义推断（`推断`）；分类/账户为规则或历史推荐（`规则` / `推荐`）；转账方向待确认（`请确认转账方向`）；模型/校验因不确定而清空账户后，若已由推荐补上则显示「推荐」，没有推荐则与「缺账户」合并显示。
   - 每个条目保存来源信息：`recognizedCategoryId/accountId/toAccountId`、`recommendedCategoryId/accountId`、`ruleId`、`inferredAccount/toAccount`，用于实时重算标记与 `categorySource`：仍等于识别值 → `nl`；仍等于规则命中值且 `ruleId` 存在 → `rule`；仍等于推荐值 → `suggestion`；用户改成其他 → `manual`。
5. 为每个条目生成唯一的幂等键：`natural-language:<parseId>:<index>`（保留 `natural-language:` 前缀，供 `TransactionForm` 识别智能识别回填来源；同一批次每次保存稳定、双击不重；重新识别生成新 `parseId`）。

- 旧的 `preview-values.ts`（单笔预填 helper）由新的 review 构建逻辑取代，删除死代码并更新其测试。

### 5.4 审批清单界面

位置：`app/natural-language-transaction.tsx` 的 `Phase` 从 `input/parsing/clarify/failure/preview` 改为 `input/parsing/clarify/failure/review`（或用新组件承载 review）。保留 `loading context` 时一起加载建议基线与汇率数据（`ensureBaseline` / 现有查询缓存），确保进入 review 时推荐值已就绪，无闪动。

**布局（Top → Bottom）**

1. 顶部 `SecondarySheetScreen`（标题沿用 `copy.title` = 一句话记账；`launcher` 来源的 scrim 行为不变）。
2. 原文卡片（复用现有 quote 样式）+ 右侧/上方「修改原文」（回 input，保留原文）；下方一行副文案「识别到 N 笔，点卡片展开修改」（单笔同样显示 1 笔）。
3. 可滚动的卡片列表（一个 `ScrollView` 或等价容器，保留底部安全区留白）：
   - 每个条目 = 一张圆角卡片（`colors.card` / `colors.border`，与现有界面一致的圆角与间距）。
   - **卡片头部（可点击区域，`accessibilityRole="button"`、`accessibilityState={{ expanded }}`）**：
     - 左侧：类型色/分类图标；同类现有 `TransactionRow` 的图标圆角底色做法。
     - 主行：备注（`note`，空时回退分类名；转账可用分类名）在左，金额在右（`−¥28.00` 样式：收入绿色、支出红色、转账蓝色；带币种符号，币种来自条目 `currency`，金额用现有格式化函数）。
     - 次行：`分类 · 付款账户 · 日期 时间`（转账为 `转出 → 转入`）；分类/账户名后面可带 `推断` / `推荐` / `规则` 小标记；日期待确认显示 `日期待确认`。
     - 右端：**箭头**（收起 ⌃ / 展开 ⌄，按用户要求：收起朝上、展开朝下；旋转动画可选），以及一个小的删除按钮（见下）。
     - 缺项时卡片边框用 warning 色，次行下方显示 `⚠ 还缺分类 · 点开补选` 之类的提示（多项缺项合并为“还差 X 项”或最紧急一条）。
   - **点击头部**：
     - 收起 → 展开：先自动收起当前展开的另一笔（其草稿已实时保存不会丢），本卡展开，并自动滚动到卡片可见；展开时箭头朝下。
     - 展开 → 收起：仅收起；不校验、不写库；草稿快照保留；下次展开恢复到最后一次编辑状态。
   - **展开区（卡片内，头部下方）**：
     - 与头部之间有分隔线；内嵌完整的 `TransactionForm`（见 5.5）。容器高度取可用视口的一部分（如 `min(640, max(360, windowHeight - 220))` dp），内部沿用 TransactionForm 自己的滚动；外层列表与外层滚动使用 `nestedScrollEnabled`，展开时保证头部/表单可见。展开卡片边框用 `colors.primary` 高亮。
     - 底部操作栏复用 `FormActionBar` 的外观，在草稿模式下按钮文案为 **「完成，收起」**、提示文案为「只更新这一笔的草稿」；点击即收起卡片（等同于点头部收起）。不显示「记一笔成功」toast，不写数据库。
     - 金额/币种/分类/账户/日期时间/备注/项目 与手工记一笔**完全相同**：金额点击弹出现有 `AmountKeypadPanel`（含算式）；金额左侧的币种符号按钮打开现有 `CurrencyPickerModal`；分类/账户/日期/时间 picker 全沿用。
     - 日期待确认的条目：传入现有 `dateSelectionRequiredMessage` 逻辑/等价提示与阻止；在用户实际选择日期前保持阻塞标记（列表卡片与底部保存按钮都要体现）。
   - **删除**：卡片头部右端（箭头旁）放小的移除按钮（图标/“删除”，保持 ≥ 40dp 命中区），弹确认「移除这一笔？」；移除只改本地清单，不写库。若删到 0 条，显示空状态（原文 + 修改原文/手动记账，隐藏底部保存栏）。
4. **底部固定操作栏**（列表滚动区之外，带底部安全区 inset）：
   - 第一行：`共 N 笔` + 按币种汇总的支出合计（多币种分别列出，例如 `支出 ¥75.00 · S/15.00`；转账不计入支出汇总；无支出时只显示笔数）。
   - 第二行（仅在有阻塞项时）：warning 文案，如 `还差 1 项待补全` 或更具体的错误。
   - 主按钮：`保存 N 笔`（N 为当前清单条目数）；有任一阻塞项或正在提交时禁用；提交中禁用防双击。样式与现有 `FormActionBar`/主按钮一致（`colors.primary`/`onPrimary`）。
   - 点击保存：见 5.6。

**返回/关闭**

- 硬件返回/关闭 sheet：若展开表单内有打开的键盘/选择器 → 先关闭弹层；否则若某卡展开 → 先收起；否则走现有 `exit`（`launcher` 来源 `BackHandler.exitApp()`，否则返回/替换首页）。不写库、不保留草稿。

**无障碍**

- 卡片头部按钮带标签与 `expanded` 状态；删除/保存/修改原文均有 `accessibilityLabel`；箭头是装饰但状态通过 `accessibilityState` 表达。

### 5.5 复用 TransactionForm：嵌入式草稿模式

不改「手工记一笔」的路径、字段和性能约束；为 `TransactionForm` 增加可选的**草稿快照**能力与操作栏覆盖，供审批清单使用：

- 新增一个草稿快照类型（如 `TransactionFormDraft`），包含表单全部可编辑状态：`type, amountText, feeText, accountId, toAccountId, categoryId, projectId, dateText, timeText, dateSelected, note, tags, currency, categoryOrigin/source`（以及 `initialValues` 中语义等价的字段）。它是表单内部状态的**原始文本级**快照（`amountText` 保留用户输入/算式，不只是分）。
- `TransactionForm` 新增可选 props（名称由实现者定，但职责如下）：
  - `initialDraft?: TransactionFormDraft`（或等价方式）：挂载时优先据此初始化全部状态（用于折叠后重新展开恢复原样）；
  - `onDraftChange?: (draft: TransactionFormDraft) => void`：任何相关状态变化的上报（低频防抖可用 rAF/微任务，但当前页收起时必须同步拿到最新值）；
  - 草稿操作栏覆盖：按钮文案（默认「完成，收起」）、提示文案、点击回调（折叠，不调用 DB save / 不显示成功 toast）。
  - 现有 `initialValues` / `mode` / `prefillPolicy` / `onSubmit` / `onSaved` 的调用方（手工记一笔、快捷记账、旧逻辑）行为不变。
- 审批页用 `prefillPolicy="explicit"`：默认值完全由 review-items 的预填/规则/推荐决定；表单内部的历史推荐、自动规则与「其他」兜底在审批页不自动干预（避免与推荐值/空值规则冲突；规则已在 5.3 构建审批条目时应用一次）。`mode="create"` 以保留与新建一致的字段校验逻辑；通过草稿模式的展平 `TxInput`（`buildTransactionInput`）在最终保存时验证。
- 审批页为每个条目维护最新草稿快照（初始来自 review-items；展开时 `initialDraft` 传入，`onDraftChange` 持续写回；收起/切换/删除都用最新快照）。卡片摘要与阻塞项由快照实时推导（金额表达式解析用现有 `evalMoneyExpr`/`buildTransactionInput`；`amountText` 无效时视为缺金额）。`categorySource` 由快照的 `categoryOrigin` 或与 `recognized/recommended` 的比对推导（见 5.3 第 4 条）。
- 切换展开条目、折叠时都不触发校验/写库；用户可能留下暂时不完整的草稿，底部保存按钮会因阻塞项而禁用。
- 表单内部的 `dateSelectionRequiredMessage` 仍按条目 `dateNeedsConfirmation` 生效；草稿快照中的 `dateSelected` 是门禁依据。
- 注意 `TransactionForm` 的 `usePreventRemove`（keypad/picker 打开时拦截返回）在嵌入式场景复用；需要在审批页的返回处理里先调用 `TransactionFormHandle.closeOverlaysIfAny()`/等价逻辑。
- 实现要求：**不得复制**表单的字段/JSX 另建一套简化编辑器；所有字段交互只能来自同一个 `TransactionForm`。`TransactionForm` 的现有单元测试（`transaction-form-save.test.tsx`、`transaction-form-type-transition.test.tsx` 等）必须保持通过，并新增草稿模式/快照恢复测试。

### 5.6 批量保存

- 新增仓储函数 `createTransactions(inputs: TxInput[])`（`src/features/transactions/repository.ts`）：
  - 先对全部输入做与 `createTransaction` 相同的 `normalize` 校验（任一不合法即抛错，不开启写入）；
  - 在单个 `withTransaction` 里逐条插入（沿用相同字段与 `onConflictDoNothing({ target: transactions.clientTag })` 幂等语义；冲突时查询已有 id 返回）；任何一条失败整批回滚（不会半截入账）；
  - 返回与 `inputs` 对齐的 id 列表。
- 新增 `useCreateTransactions()` hook（`src/features/transactions/hooks.ts`）：`mutationFn` 调仓储；成功时对每个 input 调既有的 `runBudgetCheck(input)`（fire-and-forget，与单笔一致），再调用一次 `invalidateTransactionData(qc)`。
- 保持规则/分类建议命中率统计（现有只在 `TransactionForm.save()` 调用）：
  - 批量保存成功后，对每个条目以 fire-and-forget 方式调用 `recordCategoryOutcome({ suggestionOffered, suggestionAccepted, nlOffered, nlAccepted })` 与（如命中）`touchRuleMatch(ruleId)`，失败不影响保存；口径与单笔表单一致：
    - `nlOffered` = 识别给出了分类且被保留；`nlAccepted` = 最终分类仍等于识别值；
    - `suggestionOffered` = 该条曾自动填入统计推荐分类（规则不算，规则单独由 `touchRuleMatch` 计）；`suggestionAccepted` = 最终分类仍等于该推荐值；
    - `ruleId` 命中且最终分类仍等于规则值才 `touchRuleMatch(ruleId)`。
  - 命中率统计用保存时的最终分类与 5.3 保存的来源信息比对，不依赖是否展开过表单。
- 审批页保存动作：
  1. 从每个条目的最新草稿快照用 `buildTransactionInput` 生成 `TxInput`（复用与表单相同的校验与日期/时间合并；`exchangeRate` 按条目 `currency` 用现有汇率解析逻辑计算——`CNY` 为 `RATE_SCALE`，外币从 `ratesCache` 解析，与 `TransactionForm` 的 `exchangeRateScaled` 算法一致，最好抽成共享 helper 避免两处漂移）；
  2. 附加 `tags: [SMART_TAG]`、`categorySource`、每条唯一的 `clientTag`；
  3. 若任一生成失败或存在 `dateNeedsConfirmation && !dateSelected` 阻塞项：按钮处于禁用状态，不能走到这里；
  4. `createMany.mutateAsync(inputs)`；成功 `showToast("已保存 N 笔")` 后调用现有 `exit()`；失败弹出错误对话框（复用现有提示方式），保留审批清单与草稿供重试；重复点击由提交中禁用与 `clientTag` 唯一约束双重防护。
- 不做逐条单独保存入口，确保「审批后统一批量创建」。

### 5.7 默认分类/账户推荐升级（手动记一笔 + 识别缺省）

**数据与基线（`src/features/suggestions/`）**

- `BaselineRow` 增加 `date: number`（毫秒时间戳，取 `transactions.date`；本地时区推导 `hour` 与 `weekday`）与 `currency: string`（交易币种）。金额相似度改用 `transactions.amountBaseCents`（本位币分，跨币种可比；若旧数据 `amountBaseCents <= 0` 退回 `amount`）；`fetchBaselineRows` 补选 `date`/`currency`/`amountBaseCents` 列；`BASELINE_VERSION` 升到 4（旧基线自动重建；settings 键 `suggest.baseline` 不变，不影响备份 schema）。
- 目标统计扩展（仍复用现有 `TargetStats` 聚合，控制 JSON 体积）：
  - `TargetStats` 增加 `hours: number[24]`、`weekdays: number[7]`、`currencies: Record<string, number>`（按交易时间/币种计数，`buildBaseline` 从 `date`/`currency` 得出）、条目级 `lastDateKey`；
  - 新增 `identityEntries`（三类交易统一按「身份组」聚合，带 amounts/count/time/currency 统计）：`expense`/`income` 为 `type + categoryId + accountId`，`transfer` 为 `type + categoryId + accountId + toAccountId`。它用于**跨类型的类型/分类/账户联合预测**；`transferPairs` 有向账户对与按类型的分类/账户边际统计仍保留（用于固定类型后的排序与条件化）；
  - 为「最近常用」兜底保存按类型的整体时段计数或直接用各目标计数推导（实现可自选，保持基线紧凑）。
- 评分函数（纯函数，输入 `{ amountBaseCents, currency, today, now: { hour, weekday } }`，方便测试与后续回测；调用方把当前金额换算成本位币分：`TransactionForm` 用现有 `exchangeRateScaled` 与 `toBaseCents`，审批条目用汇率缓存解析，缺汇率时退回原金额）：
  - 金额相似度仍用对数正态核 + 精确命中的精神，但改为**加权投票/归一化的后验**而不是无上限累加：同一目标按金额证据得到原始分后，按全体目标归一化（或等价置信度），避免高频目标仅凭数据量大就压过精确匹配。
  - **交易类型（支出/收入/转账）也是预测目标**：普通手工记账从输入金额开始、还没有选类型。金额确认后，若用户尚未显式指定类型，用 `identityEntries` 对**全部三种类型**的身份组打分（金额相似度 × 时段/币种软权重 × 衰减 + 常用度先验），最高的组一次给出 **`type + categoryId + accountId`（转账再加 `toAccountId`）**。若身份组置信度不足，则先按类型聚合分选出 `type`，再在该 `type` 内选分类/账户/转账账户对。没有任何历史时才退回默认 `expense` 与原有首用兜底。用户一旦显式指定类型（快捷键盘按正负号传入 `type`、深链带 `type`、或用户在表单切换类型），视为 `typeTouched`，不再自动改类型，预测只在该类型内进行。
  - **币种软权重**：按当前交易币种，参考该目标历史上使用该币种的比例（`currencies`），作为乘性软权重，样本不足时退化为 1。基准金额用本位币分对比，避免 ¥15 与 S/15 被当作同一金额混算；币种习惯本身仍用于选择目标（例如多币种消费集中在某张卡）。账户类型（`accounts.type`）不进入统计权重：它是静态属性，由识别模型的语义匹配使用；本地统计只用行为信号（金额、时段、币种、常用度）。
  - **时段/工作日软权重**：按当前时段（小时窗口，跨午夜循环）与工作日/周末，对比该目标在历史中的同类分布；样本不足时权重退化为 1；作为金额得分的乘性软权重（常数待回测调）。
  - **常用度先验**：把同类型近期（如 30 天）各目标占比作为先验平滑项，与相似度证据融合，数据稀疏时不至于被偶然一笔带偏；先验权重应小于相似度证据权重。
  - **联合身份选择（类型已定后）**：模型/用户/规则已确定 `type` 后，若分类与账户都未手选：看该 `type` 的 `identityEntries` 中「分类+账户（+转入）」组合的分数；组合足够强则同时给出该分类与账户（保证两者来自同一历史群体）；否则分别给分类、账户边际推荐。若规则已选中分类或用户手选了分类 → 账户推荐以该分类为准（优先该分类的组合统计）；反之若账户已手选 → 分类可按该账户条件化。
  - **转账**：`scoreTransferPairs` 用同样的归一化 + 时段/币种软权重；`pickAutoSelectTransferPair` 保持不变但分数语义改为置信度；成功置信度不足时用最近常用的同类型转账账户对兜底（无则保持 null）。转账分类（如「账单还款 / 账户互转」）仍走自己的分类条目打分与最近常用兜底。
  - **最近常用兜底**：无任何目标超过置信度门槛（或无金额证据）时，若类型已定则取该类型近 30 天出现最多的身份组；类型未定则取全类型近 30 天出现最多的身份组（同时得到 type/分类/账户）。30 天内没有则取最近一次使用的身份组；完全没有历史才保留旧的首用兜底（分类「其他支出/收入」、账户列表第一个、类型 `expense`）。这同时覆盖「只填金额时」「识别缺分类/账户」两种情况。
  - 阈值/常数（原 `SIGMA`、`EXACT_BONUS`、`RECENCY_HALF_LIFE_DAYS`、`AUTO_SELECT_MIN_SCORE`、`CANDIDATE_MIN_SCORE` 与新增权重）可保留常量集中定义；先按合成用例定合理值，真实数据回测后调（见第 9 节）。
- Hooks/表单集成：
  - 现有 `useCategorySuggestion` / `useAccountSuggestion` 升级为基于同一基线与上述新打分（或合并为一个 `useTransactionSuggestion`，入参包含 `type?: TransactionType | null` — `null` 表示类型也待预测 — 以及当前币种、换算后的本位币金额）。
  - 普通「记一笔」（路由无 `type` 参数）从金额键盘确认进入表单时，不把默认的 `expense` 当成用户已选：`TransactionForm` 新增 `typeTouched` 状态，初始为「来源是否显式指定了类型」（快捷键盘 +/− 对应的 `type`、深链 `type` 视为显式；纯键盘确认进来的默认 `expense` 视为未选）。在 `prefillPolicy === 'suggest' && mode === 'create'` 下、金额确认后（`confirmedAmountCents`）把当前币种与换算后的本位币金额传给新打分：
    - `typeTouched === false`：一次应用预测的 `type`（若与当前不同则走与手动切换相同的重置逻辑、重置 `accountTouched`/`categoryTouched` 为未手选），并联动给出对应分类、付款账户（转账时再给转入账户与转账分类）；
    - 用户之后切换类型 → `typeTouched = true`；在未手选类型前修改金额 → 随金额重新预测 type/分类/账户；已手选的类型/分类/账户不再被自动覆盖；
    - 固定类型后（模型识别的条目、深链、`typeTouched` 后）：分类未手选且无规则命中 → 推荐分类/最近常用兜底；账户未手选 → 推荐账户/最近常用/联合账户；`transfer` 用分类推荐 + `transferPairs` 置信度/最近常用账户对（见上）。
  - 规则（`useRuleSuggestion`）优先级保持高于统计推荐；规则依赖当前类型，在预测类型应用后按该类型匹配；规则命中分类后，账户推荐按该分类条件化（手动表单与审批条目两条路径一致）。
  - 现有「其他」分类兜底 effect 与 `effectiveAccountId = accounts[0]` 的兜底顺序要调整为：手选/类型预测（含 `typeTouched`）> 规则 > 统计推荐（含联合/条件）> 最近常用兜底 > 首用兜底；类型未手选时的默认 `expense` 只作为无历史时的最终兜底，不能阻止类型预测。
  - `orderByScore`/账户排序仍可用（分数语义变为置信度/排序键），`pickAutoSelect` 等接口同步调整；`recordCategoryOutcome` 的 `suggestionOffered` 行为保持（审批页的补记见 5.6）。
  - 识别审批页的 review-items **直接调用同一套纯函数**（传入基线、`now`、当前币种与换算后的本位币金额、规则列表；类型已由模型确定，只在该类型内选分类/账户/转账对）为缺省字段计算规则/推荐，不通过 React hook，确保两处判据一致。
  - 备注仍然只通过用户自建规则影响分类（本次不新增备注/商户学习；用户明确说问题与备注无关）。

**同步调整的文案**

- `labels.json`：placeholder/hint/examples 体现可一次说多笔与审批清单（如「午饭 28，打车 15」「昨天用招行信用卡吃饭 15 索尔」）；clarify 文案改为「没有识别到可以记账的交易……」；新增审批清单文案（`完成，收起`、`保存 N 笔`、`还差 X 项待补全`、`日期待确认`、`推断`、`推荐`、`移除这一笔？`、`已保存 N 笔` 等）。用户可见文案不出现服务商名。
- 旧 `review`/`reviewPredictedAccount`/`dateReview` 单笔 banner 文案按新界面移除或替换（不再在审批页显示旧版横幅）。

## 6. 兼容性与数据边界

- 不改数据库 schema、迁移、备份 schema；`transactions.tags`、`categorySource` 值域不变；基线的 `BASELINE_VERSION` 变化只触发 `settings['suggest.baseline']` 重建，不需要迁移脚本。
- `llm_usage`：仍一次提交一条 `source='nl'` 记录（多笔不拆多次调用；提示词里的账户类型/币种不参与计费逻辑）。
- 快捷记账（native keypad / handoff）和桌面快捷方式：不修改其启动路径；`TransactionForm` 新 props 全部可选、默认关闭；现有相关测试必须通过。
- 输入长度从 200 → 500 字、响应解析扩展会影响现有 `requests/field-contract/parser/validation-parity` 测试与 `application-context` 的上下文结构测试：按新契约更新快照/夹具，不删除覆盖用例；`validation-parity.json` 里因「字面锚定」移除而变化的 `violations`/`issues`/`inferredFields` 需更新预期并在评审说明。
- 所有识别条目仍只生成草稿；唯一写库入口是审批页「保存 N 笔」，DB 写入原子。

## 7. 测试与验收

默认验证命令：`npm run typecheck` + `npm test`（不构建 APK、不发版）。

**单元测试（必须新增/更新）**

1. `natural-language/__tests__/field-contract.test.ts`：多条目响应解码；`quote` 清理与子串校验/回退；超条数/非法嵌套/截断/未知 type 过滤；全部账户可被解码（含 `招行信用卡` 语义账户 ID）；金额推导按条目证据；`transactions: []` 合法。
2. `parser.test.ts` / `requests.test.ts`（若有）：一次请求、新 system 提示词含账户目录 `{id,name,type,currency}`、500 字上限、`max_tokens`；取消/畸形响应/保留边界守卫不回归。
3. `validation.test.ts` / parity：按 `quote` 分离日期与币种（「昨天…PEN，今天…CNY」各自正确）；去除字面锚定后账户被保留且 `inferredFields` 正确；uncertainty/同名账户仍进入确认处理；转账方向提示；旧 parity 预期更新。
4. 新 `review-items.test.ts`：多笔拆分后草稿字段；缺金额/分类/账户的推荐预填（带 source/tag）；规则优先于统计推荐且记 `ruleId`；因不确定被清空的账户也会被推荐预填并标「推荐」，无推荐则阻塞；无基线时留空；日期待确认门禁；删除后剩余；幂等键唯一；`categorySource` 推导（nl/rule/suggestion/manual）。
5. `suggestions/model.test.ts`：类型预测（给定金额可选出 income/transfer 而不总落 expense）、类型+分类+账户身份组联合选择（来自同一群体）、类型固定后联合 pair 选择（分类+账户来自同一群体）、分类已选时账户条件化、时段/工作日软权重、币种软权重、跨币种以本位币金额比较（¥15 与 S/15 不混算）、常用度先验、最近常用兜底（类型已定/未定；30 天/最近一笔/无历史首用）、转账分类推荐与转账 pair fallback、版本升级触发重建；原有用例语义按新分数更新。
6. repository/hook 测试（若现有测试模式适用）：`createTransactions` 原子回滚、幂等 clientTag、返回顺序；`invalidateTransactionData` 调用一次；`runBudgetCheck` 每条一次；保存后 `recordCategoryOutcome` / `touchRuleMatch` 按最终分类来源正确调用。
7. UI 测试（重写 `preview-route.test.tsx` 或新增）：解析后进入 review 卡片列表；点头部展开/收起；展开的 `TransactionForm` 收到正确初始草稿、`prefillPolicy="explicit"`、`clientTag`、`dateSelectionRequiredMessage`；切换条目保留草稿；底部保存按钮按阻塞项禁用/启用；点保存调用 `createTransactions` 与命中率统计调用多次不重复且成功后退出；删除确认；空结果 → clarify；失败重试与修改原文保留文本；`launcher` scrim 不回归。
8. 手动记一笔类型预测测试（扩展 `transaction-form-save.test.tsx` / 新增）：键盘确认进表单未选类型时应用预测的 type 并联动分类/账户；切换类型后 `typeTouched` 阻止后续覆盖；快捷键盘/深链显式 type 初始即锁定；无历史退回 `expense`。

**手测清单（实现完成后由验收者跑）

- 单笔识别 → 1 张卡片 → 直接保存 1 笔；展开改金额/币种/分类/账户/日期/备注 →「完成，收起」→ 保存。
- 多笔（如「午饭 28，打车 15，咖啡 32」）→ 3 张卡片；展开第 2 笔时第 1 笔自动收起；修改后切到第 3 笔再切回，修改仍在。
- 「昨天用招行信用卡吃饭 15 索尔，今天打车 12 索尔」→ 两笔日期/币种正确，账户语义匹配到目录中对应信用卡并带「推断」。
- 缺分类/金额/账户的条目 → 黄框提示、底部按钮禁用；展开补全或删除后恢复可点。
- 双击保存只生成 N 条；失败（如注入错误）整批回滚且清单保留。
- 手动记一笔仅输入金额时，先预测交易类型（支出/收入/转账）并联动对应的分类与账户；用户手选类型后不再被自动改；显式类型（快捷键盘/深链）保持不被覆盖；无历史时默认支出与原有兜底；快捷记账/桌面快捷方式入口不回归。

## 8. 实现顺序与留给实现者的事项

建议实现顺序（细节由计划文档展开）：

1. 数据层与纯函数：review-items 构建、field-contract 批量解码、validation 的 quote/语义账户、suggestions 模型 v4 与其 hooks；先让纯函数单测绿。
2. 仓储与 hooks：`createTransactions`、`useCreateTransactions`、汇率解析共享 helper。
3. `TransactionForm` 草稿模式（props 可选、旧调用不变），补测试。
4. 审批清单 UI + `app/natural-language-transaction.tsx` 重构与测试。
5. 文案、清理旧 `preview-values` 路径与残留 banner，跑全量 typecheck/test。

留给实现者自行决定的实现细节：组件文件命名/拆分、`hours/weekdays` 在基线里的具体压缩格式、归一化公式的具体常数与命名、UI 间距/动画时长（沿用现有 theme/motion 语汇）、`TransactionForm` 新 props 的命名。**不可改变**：记账字段语义、提示词中的公开契约字段名、界面已确认的交互（同屏折叠卡片、箭头方向、展开=同一 TransactionForm、底部统一保存、金额键盘/币种按钮沿用）、被删除的旧行为（字面账户锚定、单笔 clarify 对多笔的拦截）。

## 9. 后续（待设备连接后）

- 用 adb 拉取设备交易数据（仅本机使用，不上传）跑**留一法回测**：逐笔用其之前的交易预测该笔的分类/账户（旧算法 vs 新算法 top-1 命中率、错选分布），据此调整 `SIGMA`、时段权重、先验权重、门槛与兜底窗口等常数；回测脚本/结果不改变产品契约，仅调 `suggestions/model.ts` 常量并补回归用例。
