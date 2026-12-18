# 秘鲁索尔（PEN）接入 + 汇率源修复 设计

- 日期：2026-12-18
- 状态：已批准（用户决定：不做真机验证，检查通过后直接发版）。实现后的独立评审带来修订，见第 9 节；正文已按最终实现改写。
- 范围：新增秘鲁索尔为可记账币种；修复已失效的新浪 / 腾讯汇率源；发布 v0.0.18

## 1. 目标

1. PEN 与现有 10 个外币同等接入：可选、可显示、可换算为本位币、一句话可识别。
2. 汇率恢复「国内优先」（新浪 → 腾讯 → open.er-api），且每个支持币种都拿得到实时汇率。
3. 不改本位币（仍是 CNY），不改备份 schema，不涉及数据库迁移。

## 2. 现状（2026-12-18 实测）

币种清单写死在 5 处，其余位置全部派生：

| 位置 | 作用 |
|---|---|
| `src/lib/money.ts` `CURRENCY_SYMBOLS` | 符号表；`SUPPORTED_CURRENCIES` 由它派生 |
| `src/i18n/zh.ts` `currencyNames` | 币种中文名 |
| `src/features/currency/repository.ts` | 内置兜底汇率 `DEFAULT_RATES`、新浪 / 腾讯代码映射 |
| `src/features/transactions/natural-language/currency-evidence.ts` `MARKER_TABLE` | 一句话识别的币种标记；模型币种白名单与提示词清单由它派生 |
| `modules/quick-keypad/.../QuickKeypadActivity.kt` | 原生快捷键盘的符号表与代码表 |

另有一处散文式列举：`natural-language/prompts.json` 的 `transactionSystem`。备份 schema 中币种是 `z.string()`，无白名单。

汇率源：

- **新浪**：现用代码（`USDCNY` 等）返回 `var hq_str_sys_auth="FAILED";`。可用的代码带 `fx_s` 前缀（`fx_susdcny` … `fx_spencny`），请求必须带 `Referer`，否则返回 `Forbidden`。
- **腾讯**：现用代码（`fx_susdcny` 等）返回 `v_pv_none_match="1";`（同一端点的股票代码正常）。可用代码为 `fxUSDCNY` 形式。现有 `parseTencent` 取「前两个正数」的中点，在真实布局下会把首字段 `310` 当成报价。
- **open.er-api**：正常。
- 结论：线上实际只有末位兜底的 open.er-api 在工作。

## 3. 币种接入

5 处清单各追加 PEN：

| 位置 | 值 |
|---|---|
| `CURRENCY_SYMBOLS` | `PEN: 'S/'` |
| `currencyNames` | `PEN: "秘鲁索尔"` |
| `DEFAULT_RATES` | `PEN: 1.93`（当日市场价 1.9357，仅离线兜底） |
| 新浪 / 腾讯代码映射 | `fx_spencny`；腾讯无此品种，见第 5 节 |
| `QuickKeypadActivity.kt` | `"PEN" to "S/"`，代码表追加 `"PEN"` |

币种选择器、汇率页、账户币种、open.er-api、模型币种白名单均自动包含，无需改动。

## 4. 一句话识别

- `MARKER_TABLE` 追加 `{ code: 'PEN', markers: ['秘鲁索尔', '秘鲁新索尔', '索尔', 'S/', 'S/.', 'S／', 'PEN'], uppercaseOnly: true }`。`S/.` 是秘鲁本地的常见写法，`S／` 是中文输入法打出的全角斜杠（二者为评审后补充）。
- `PREFIX_ONLY` 由 `/^[A-Za-z$€£₩＄]+$/` 改为同时接受 `/`、`／`、`.`，使 `S/ 35`、`S/35`、`S/. 35`、`S／35` 作为前置符号可识别。含这些字符的标记只有秘鲁索尔的符号，其余币种行为不变。
- **标记的外侧不能紧贴 ASCII 字母**；符号 / 代码在数字前时，它前一个字符也不能是 ASCII 数字（评审后补充，对所有币种生效）。`PS/2键盘 200元`、`IPS/144Hz显示器 2000元`、`流量 100Mbps/ 30元`、`SAP S/4HANA 订阅 2000元`、`AutoCAD 2025 订阅 1200元` 都不产生证据。这一条只去误报：紧贴字母的片段本来就不是币种写法。
- **`uppercaseOnly` 的币种，字母代码必须全大写才算证据**（评审后补充）。`Surface Slim Pen 2，花了700元` 里的 Pen 不是秘鲁索尔，交给模型判断；`PEN 25`、`25PEN` 仍是证据。只对 PEN 生效——`PEN` 与常用英文单词同形，其余代码没有这个问题，`2.99usd` 这类既有币种的小写代码仍是原文证据。
- `CURRENCY_HINTS` 自动变为 `PEN(秘鲁索尔/秘鲁新索尔/索尔/S/)`，进入请求提示词的支持币种清单。
- `prompts.json` 的 currency 段落中，外币标记列举追加「秘鲁索尔/索尔/S/」。
- 裁决逻辑不变：全句唯一的外币证据优先于模型；无证据时模型可从白名单选 PEN；都没有则 CNY。
- 标记仍须紧邻数字：中文词只能跟在数字后，所以「雷神索尔 200」「索尔手办 300」不产生证据。

## 5. 汇率源

### 5.1 代码映射（均为人民币 / 1 外币，标「100」者除外）

| ISO | 新浪 | 腾讯 | 腾讯单位 |
|---|---|---|---|
| USD | `fx_susdcny` | `fxUSDCNY` | 1 |
| EUR | `fx_seurcny` | `fxEURCNY` | 1 |
| JPY | `fx_sjpycny` | `fxJPYCNY` | 100 |
| HKD | `fx_shkdcny` | `fxHKDCNY` | 1 |
| GBP | `fx_sgbpcny` | `fxGBPCNY` | 1 |
| AUD | `fx_saudcny` | `fxAUDCNY` | 1 |
| CAD | `fx_scadcny` | `fxCADCNY` | 1 |
| SGD | `fx_ssgdcny` | `fxSGDCNY` | 1 |
| KRW | `fx_skrwcny` | — | — |
| TWD | `fx_stwdcny` | `fxTWDCNY` | 1 |
| PEN | `fx_spencny` | — | — |

新浪的 `fx_s100jpycny`、`fx_s100krwcny` 返回空串，按 1 外币报价的 `fx_sjpycny`（0.0416）、`fx_skrwcny`（0.0050）才是有效代码。

### 5.2 报文布局

新浪（逗号分隔）：

```text
var hq_str_fx_susdcny="10:56:01,6.7061000000,6.7065000000,6.7061000000,40.0000000000,6.7060000000,6.7095000000,6.7055000000,6.7065000000,在岸人民币,…";
var hq_str_fx_spencny="10:56:55,1.9357336431,1.9357336431,1.9357336431,78.7954170000,1.9357336431,1.9409937888,1.9331142471,1.9357336431,秘鲁索尔兑人民币,…";
```

字段序号：0 时间，1 最新价，2 买入价，3 卖出价，5 最低，6 最高，7 昨收，8 开盘，9 名称。

腾讯（`~` 分隔，GBK 编码）：

```text
v_fxUSDCNY="310~美元人民币~USDCNY~6.7064~0~20261218105725~6.7052~6.7060~6.7093~6.7053~6.7063~6.7066~…";
v_fxJPYCNY="310~百日元人民币~JPYCNY~4.1506~0~…";
```

字段序号：0 市场代码，1 名称，2 代码，3 最新价，5 时间，6 买入价，7 卖出价，8 最高，9 最低，10 昨收，11 开盘。

两个源只解析数值字段。RN 把响应按 UTF-8 解码，中文名称会乱码，不影响解析。

### 5.3 取值规则

买卖价都有效则取中点，否则取最新价；都无效则跳过该币种。单位为 100 的 ÷100。

### 5.4 链路规则

由「任一源成功即返回」改为「首个成功的源为主，它没覆盖的币种继续向后问」：

```text
merged = {}
for source in [sina, tencent, erApi]:
    missing = 支持币种（除 CNY）里不在 merged 中的
    if missing 为空: break
    try:
        rates = await source()            # 10 秒超时
        if rates 为空: 记入 tried（<源名>:empty），继续下一个源
        把 rates 中属于 missing 的币种并入 merged   # 先到的源优先
    catch:
        记入 tried
if merged 为空: throw 所有汇率源均失败 (tried)
return merged
```

- 新浪完整成功：与现状一致，不触达腾讯与 open.er-api，无额外请求。
- 腾讯成功（新浪失败）：KRW、PEN 由 open.er-api 补齐。
- 补缺口的请求失败：保留已得到的结果，不抛错。
- 全部失败：抛错，调用方保留旧缓存（现状不变）。
- 源返回 200 但一个币种都解析不出（代码失效、布局变了）：记为 `<源名>:empty`，与抛错同样处理（评审后补充；否则报错信息里看不出是谁没给数据）。

`refreshRates` 仍按 `SUPPORTED_CURRENCIES` 过滤后整体写入缓存，但**这次没拿到的币种沿用缓存里上一次的实时值**（评审后修订，原设计为「不变」）。原因：腾讯没有 KRW、PEN，补缺口的 open.er-api 又不通时，只写入拿到的 9 个币种会让 KRW、PEN 在读取时回落到 `DEFAULT_RATES`——把上次的真实值换成手写近似值（KRW 差约 6%），而且 `fetchedAt` 已刷新，24 小时内不会重试。从未拿到过的币种（升级后第一次刷新就遇到部分成功）仍在读取时回落 `DEFAULT_RATES`，与原行为一致。

### 5.5 超时

每个源 10 秒（`AbortController` + `setTimeout`），覆盖从发起到读完响应体。RN 自带的 OkHttpClient 的 connect / read / write 超时均为 0，现状下任何一个源挂起都会让刷新无限期停在「刷新中」。超时按失败处理，回落到下一个源。

### 5.6 Referer

Android 上 RN 把调用方的请求头原样交给 OkHttp（`NetworkingModule.kt`：`requestBuilder.headers(requestHeaders)`），现有代码已为新浪请求附带 `Referer: https://finance.sina.com.cn/`，保持不变。

## 6. 可执行验证

`src/lib/__tests__/money.test.ts`

- `formatCentsWithSymbol(1999, 'PEN')` → `S/19.99`；`SUPPORTED_CURRENCIES` 含 `PEN`。

`natural-language/__tests__/currency-evidence.test.ts`

- 命中：`打车花了35索尔`、`S/ 35打车`、`午饭S/35`、`S/. 35打车`、`S/.35`、`午饭S／35`、`花了50秘鲁索尔`、`花了50秘鲁新索尔`、`25PEN`、`PEN 25打车`。
- 不命中：`雷神索尔200`、`买了索尔手办300元`；以及评审后补充的 `买了Surface Slim Pen 2，花了700元`、`买了Surface 2 Pen，700元`、`PS/2键盘 200元`、`IPS/144Hz显示器 2000元`、`流量 100Mbps/ 30元`、`SAP S/4HANA 订阅 2000元`、`AutoCAD 2025 订阅 1200元`。
- 既有币种不受影响：`usd 2.99`、`s/ 35打车`（符号不限大小写）仍命中。
- 多种外币并存：`3.99美元和50索尔` 不产生证据。
- `CURRENCY_HINTS` 含 `PEN(秘鲁索尔/秘鲁新索尔/索尔/S/)`；`SUPPORTED_TRANSACTION_CURRENCIES` 与 `SUPPORTED_CURRENCIES` 完全一致（两份清单各自手写，漏改一边时模型会被拒绝一个汇率表已支持的币种）。

`currency/__tests__/repository.test.ts`（夹具取自 2026-12-18 的真实报文）

- 新浪：按 `fx_s` 布局取买卖中点，全部 11 个币种按 1 外币计，含 PEN；请求带 Referer；完整时不触达腾讯与 open.er-api；买卖价缺失时退回最新价。
- 腾讯：按 `~` 布局取买卖中点，不把 `310` 当报价；日元 ÷100；名称乱码或前面多出一个字段都不影响解析。
- 补缺口：新浪失败、腾讯成功时，第三次请求发往 open.er-api，且只并入 KRW、PEN；这次请求失败时保留腾讯结果。
- 先到的源优先：后一个源返回的币种若已由前面的源提供，不覆盖。
- open.er-api：取倒数得 rateToCNY（现有用例保留）。
- 超时：某源挂起超过 10 秒视为失败并回落。
- 全部失败：抛错且文案含「汇率源」；源返回 200 但解析不出任何币种时，文案里记下 `<源名>:empty`。
- `refreshRates`（评审后补充）：部分成功时没拿到的币种沿用上次缓存的实时值，拿到的新值不被旧缓存盖住；没有旧缓存时没拿到的币种不写入；全部源失败时不写缓存。
- `getRatesSync`（评审后补充）：缓存写于新增币种之前时，缺的币种用内置兜底值补齐。

工具链

- `npm run typecheck`、`npm test`。
- `cd android && ./gradlew :quick-keypad:compileReleaseKotlin`（原生快捷键盘的符号表与代码表）。
- 不做真机验证（用户决定）。

## 7. 提交与发布

- 提交到 master，发布脚本要求工作区干净：
  - `docs: design Peruvian Sol support and rate-feed repair`
  - `docs: plan Peruvian Sol support and rate-feed repair`
  - `docs: fold review fixes into the Peruvian Sol design`（第 9 节的修订）
  - `feat(currency): add Peruvian Sol (PEN) and repair the Sina/Tencent rate feeds`
- 发布：`npm run release -- --notes "<feat 提交标题>"` → v0.0.18（versionCode 18），正式版。发版说明显式指定，避免把两个文档提交带进应用内更新日志。

## 8. 不做的

- 不改本位币，不增加手动改汇率，不显示汇率来源。
- 不新增瑞郎、纽元等品种。
- 不修腾讯没有的品种（韩元、秘鲁索尔）——由 open.er-api 补缺口解决。
- 不更新其余 10 个币种的 `DEFAULT_RATES`（仍是手写近似值，只在离线首次启动或从未拿到过实时值时用到）。
- 不给汇率加合理区间校验（源方改报价单位时不会被发现）。
- 不处理 `src/components/navigation/__tests__/tab-pager.test.tsx` 的既有间歇失败：与本次改动无关，交替对照（未改动的代码 30 次失败 7 次，带本次改动 30 次失败 5 次）证明失败率相同。

## 9. 评审后修订（2026-12-18）

实现完成后做了一次独立代码评审，两条 Important 问题都在提交前修掉。它们超出了第 4 节原稿的「裁决逻辑不变」和第 5.4 节原稿的「`refreshRates` 不变」，上文已按最终实现改写：

1. **一句话识别误判**（由新增的 `PEN`、`S/` 标记引入；原文证据优先于模型，记错时没有任何提示）：
   - `买了Surface Slim Pen 2，花了700元`、`买了Surface 2 Pen，700元` → 原判为 PEN。
   - `PS/2键盘 200元`、`IPS/144Hz显示器 2000元`、`流量 100Mbps/ 30元`、`SAP S/4HANA 订阅 2000元` → 原判为 PEN。
   - 既有的同类误报 `AutoCAD 2025 订阅 1200元` → 原判为 CAD，一并修掉。
   - 修法见第 4 节的两条边界规则。只加「标记前不能是字母」挡不住 `Pen 2`，所以另加「`uppercaseOnly` 的代码必须全大写」；这条只对 PEN 生效，因为手机键盘在数字后默认小写，`2.99usd` 是真实输入，对全部币种要求大写会让既有币种的这类输入从本地确定退成靠模型判断。
2. **部分成功时汇率回退**（由链式补缺口引入）：见第 5.4 节 `refreshRates`。
3. 顺带：源返回 200 但解析不出币种时记入报错信息；补 `S/.`、`S／` 两种写法；补买卖价缺失、名称乱码、旧缓存缺币种、两份币种清单一致性等测试。
