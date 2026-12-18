# 秘鲁索尔（PEN）接入 + 汇率源修复 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把秘鲁索尔（PEN）接入为第 11 个外币，并把已失效的新浪 / 腾讯汇率源修到可用，然后发布 v0.0.18。

**Architecture:** 币种清单仍是「符号表派生」——5 处写死的清单各追加一行，其余位置自动跟随。汇率源保持 `fetchLiveRates` 单点适配器，改为「源表 + 各自解析函数 + 链式补缺口」，每源带 10 秒超时；部分成功时没拿到的币种沿用上次缓存的实时值。一句话识别为新增的 `PEN` / `S/` 标记加了字母边界与大写要求，避免把普通文本当成币种证据。设计文档：[2026-12-18-peruvian-sol-rate-feeds-design.md](../specs/2026-12-18-peruvian-sol-rate-feeds-design.md)。

**Tech Stack:** TypeScript、React Native 0.86 / Expo 57、Jest（jest-expo）、Kotlin（原生快捷键盘模块）、Gradle。

## Global Constraints

- 本位币不变，仍是 CNY。
- 备份 schema 不变（币种是 `z.string()`），`BACKUP_SCHEMA_VERSION` 不动，不涉及数据库迁移。
- 金额一律整数分运算，不经过 float 乘除（`src/lib/money.ts` 顶部约定）。
- 提交粒度按已批准的设计：全部任务验证通过后只做一个 feat 提交（`feat(currency): add Peruvian Sol (PEN) and repair the Sina/Tencent rate feeds`），不发版不 bump 版本号；版本只随 `npm run release` 变更。
- 不做真机验证（用户决定）。
- 文档、注释用中文；代码标识符用英文。
- 汇率源的代码、字段序号、报价单位以 2026-12-18 实测报文为准，夹具原样取自当日报文。
- 独立代码评审提出的 Important 问题在提交前修掉。与本次改动无关的问题不在范围内——包括 `src/components/navigation/__tests__/tab-pager.test.tsx` 的既有间歇失败（见「执行记录」）。
- 本文代码块由脚本从真实文件抽取。实测报文这类长串不要手抄：手抄过一次，20 行里抄错了 1 行。

## 文件结构

| 文件 | 动作 | 职责 |
|---|---|---|
| `src/lib/money.ts` | 修改 | `CURRENCY_SYMBOLS` 追加 `PEN: 'S/'` |
| `src/lib/__tests__/money.test.ts` | 修改 | PEN 符号格式化 |
| `src/i18n/zh.ts` | 修改 | `currencyNames` 追加 `PEN: "秘鲁索尔"` |
| `modules/quick-keypad/android/src/main/java/expo/modules/quickkeypad/QuickKeypadActivity.kt` | 修改 | 原生快捷键盘的符号表与代码表追加 PEN |
| `src/features/transactions/natural-language/currency-evidence.ts` | 修改 | `MARKER_TABLE` 追加 PEN；`PREFIX_ONLY` 接受 `/`、`／`、`.`；标记加字母边界与 `uppercaseOnly` |
| `src/features/transactions/natural-language/__tests__/currency-evidence.test.ts` | 修改 | PEN 识别正反例、边界反例、提示词清单、两份币种清单一致性 |
| `src/features/transactions/natural-language/prompts.json` | 修改 | 外币标记列举追加秘鲁索尔 |
| `src/features/currency/repository.ts` | 修改 | `DEFAULT_RATES` 追加 PEN；新浪 / 腾讯代码与解析；链式补缺口；超时；部分成功时沿用旧缓存 |
| `src/features/currency/__tests__/repository.test.ts` | 修改 | 真实报文夹具、链路、超时、缓存读写 |

---

### Task 1: 币种清单接入 PEN

**Files:**
- Modify: `src/lib/__tests__/money.test.ts`
- Modify: `src/lib/money.ts`
- Modify: `src/i18n/zh.ts`
- Modify: `src/features/currency/repository.ts`
- Modify: `src/features/currency/__tests__/repository.test.ts`
- Modify: `modules/quick-keypad/android/src/main/java/expo/modules/quickkeypad/QuickKeypadActivity.kt`

**Interfaces:**
- Consumes: 无。
- Produces: `CURRENCY_SYMBOLS.PEN === 'S/'`；`SUPPORTED_CURRENCIES`（`currency/repository.ts`）含 `'PEN'`；`DEFAULT_RATES.PEN` 为正数。Task 2、3 依赖 `SUPPORTED_CURRENCIES` 含 PEN。

- [x] **Step 1: 写失败的测试**

`src/lib/__tests__/money.test.ts`，在 `按币种取符号，未知币种回退 ¥` 用例里追加两行：

```ts
    expect(formatCentsWithSymbol(1999, 'PEN')).toBe('S/19.99');
    expect(formatCentsWithSymbol(-1999, 'PEN')).toBe('-S/19.99');
```

`src/features/currency/__tests__/repository.test.ts`，把 import 改为（`SOURCE_TIMEOUT_MS` 到 Task 3 才实现，届时整份文件会替换）：

```ts
import { DEFAULT_RATES, SUPPORTED_CURRENCIES, fetchLiveRates, isStale } from '../repository';
```

并在文件末尾追加：

```ts
describe('SUPPORTED_CURRENCIES', () => {
  it('含秘鲁索尔（PEN），且带内置兜底汇率', () => {
    expect(SUPPORTED_CURRENCIES).toContain('PEN');
    expect(DEFAULT_RATES.PEN).toBeGreaterThan(0);
  });
});
```

- [x] **Step 2: 运行测试，确认失败**

Run: `npx jest src/lib/__tests__/money.test.ts src/features/currency/__tests__/repository.test.ts`
Expected: FAIL —— `formatCentsWithSymbol(1999, 'PEN')` 得到 `'¥19.99'`；`SUPPORTED_CURRENCIES` 不含 `'PEN'`。

- [x] **Step 3: 最小实现**

`src/lib/money.ts`：

```ts
  CAD: 'C$',
  PEN: 'S/',
};
```

`src/i18n/zh.ts`（文件用 Tab 缩进、双引号）：

```ts
		CAD: "加元",
		PEN: "秘鲁索尔",
	} as Record<string, string>,
```

`src/features/currency/repository.ts`：

```ts
  CAD: 5.25,
  PEN: 1.93,
};
```

`QuickKeypadActivity.kt`：

```kotlin
        // Keep this map in sync with src/lib/money.ts.
        private val CURRENCY_SYMBOLS = mapOf(
            "CNY" to "¥", "USD" to "$", "EUR" to "€", "GBP" to "£", "JPY" to "￥",
            "HKD" to "HK$", "TWD" to "NT$", "KRW" to "₩", "SGD" to "S$", "AUD" to "A$", "CAD" to "C$",
            "PEN" to "S/",
        )
        private val CURRENCY_CODES = listOf(
            "CNY", "USD", "EUR", "GBP", "JPY", "HKD", "TWD", "KRW", "SGD", "AUD", "CAD", "PEN",
        )
```

- [x] **Step 4: 运行测试，确认通过**

Run: `npx jest src/lib/__tests__/money.test.ts src/features/currency/__tests__/repository.test.ts`
Expected: PASS

- [x] **Step 5: 核对 Kotlin 侧两处都加了 PEN**

Run: `grep -c '"PEN"' modules/quick-keypad/android/src/main/java/expo/modules/quickkeypad/QuickKeypadActivity.kt`
Expected: `2`（编译在 Task 4 一并验证）

---

### Task 2: 一句话识别 PEN

只在 `MARKER_TABLE` 加一行是不够的。原文证据优先于模型（`validation.ts`：`currencyEvidence ?? modelCurrency ?? "CNY"`），判错时没有任何提示。而新增的两个标记都会撞上普通文本：

- `PEN` 与英文单词 pen 同形：`买了Surface Slim Pen 2，花了700元` 里的 `Pen 2` 会被当成 700 秘鲁索尔。
- `S/` 是 `PS/2`、`IPS/144Hz`、`100Mbps/`、`SAP S/4HANA` 的片段。

所以同时加两条规则，都写在下面的测试里：

1. 标记的外侧不能紧贴 ASCII 字母；符号 / 代码在数字前时，它前一个字符也不能是 ASCII 数字。对所有币种生效，顺手收掉既有的 `AutoCAD 2025` → CAD。
2. `uppercaseOnly` 的币种，字母代码必须全大写才算证据。只给 PEN 打开：手机键盘在数字后默认小写，`2.99usd` 是真实输入，对全部币种要求大写会让既有币种的这类输入从本地确定退成靠模型判断。

**Files:**
- Modify: `src/features/transactions/natural-language/__tests__/currency-evidence.test.ts`（全文替换）
- Modify: `src/features/transactions/natural-language/currency-evidence.ts`（`MARKER_TABLE` 到文件末尾）
- Modify: `src/features/transactions/natural-language/prompts.json`

**Interfaces:**
- Consumes: Task 1 的 `SUPPORTED_CURRENCIES`（模型白名单 `SUPPORTED_TRANSACTION_CURRENCIES` 应与之保持一致）。
- Produces: `naturalLanguageCurrencyEvidence(text)` 签名不变。对「35索尔」「S/ 35」「S/. 35」「S／35」「25PEN」「PEN 25」返回 `'PEN'`；对 `Surface Slim Pen 2，花了700元`、`PS/2键盘 200元` 等返回 `null`。`CURRENCY_HINTS` 含 `"PEN(秘鲁索尔/秘鲁新索尔/索尔/S/)"`；`SUPPORTED_TRANSACTION_CURRENCIES` 含 `'PEN'`（`field-contract.ts` 据此放行模型输出）。

- [x] **Step 1: 写失败的测试**

`currency-evidence.test.ts` 全文替换为：

```ts
import { SUPPORTED_CURRENCIES } from "../../../currency/repository";
import {
  CURRENCY_HINTS,
  SUPPORTED_TRANSACTION_CURRENCIES,
  naturalLanguageCurrencyEvidence,
} from "../currency-evidence";

describe("Natural language currency evidence", () => {
  it.each([
    ["订阅YouTube Premium花了2.99美元", "USD"],
    ["Netflix 2.99刀", "USD"],
    ["$2.99", "USD"],
    ["US$2.99", "USD"],
    ["花了两千欧", "EUR"],
    ["3.5欧", "EUR"],
    ["打车花了60港币", "HKD"],
    ["HK$300打车", "HKD"],
    ["6000円", "JPY"],
    ["买咖啡3.5英镑", "GBP"],
    ["5万韩元", "KRW"],
    ["坐地铁2.5新币", "SGD"],
    ["超市消费120澳元", "AUD"],
    ["交学费2000加元", "CAD"],
    ["兑换了100美元，约720人民币", "USD"],
    ["打车花了35索尔", "PEN"],
    ["S/ 35打车", "PEN"],
    ["午饭S/35", "PEN"],
    ["S/. 35打车", "PEN"], // 秘鲁常见写法 S/.
    ["S/.35", "PEN"],
    ["午饭S／35", "PEN"], // 中文输入法打出的全角斜杠
    ["s/ 35打车", "PEN"], // 符号不限大小写
    ["usd 2.99", "USD"], // 既有币种的小写代码仍是原文证据
    ["花了50秘鲁索尔", "PEN"],
    ["花了50秘鲁新索尔", "PEN"],
    ["打车25PEN", "PEN"],
    ["PEN 25打车", "PEN"],
  ])("detects %j", (text, expected) => {
    expect(naturalLanguageCurrencyEvidence(text)).toBe(expected);
  });

  it.each([
    ["午饭吃了25元"],
    ["打车30块"],
    ["买了把刀花了30元"],
    ["两把刀30元"],
    ["会员费2.99"],
    // 「索尔」作名词且不紧邻数字后的位置：不是币种证据
    ["雷神索尔200"],
    ["买了索尔手办300元"],
    // 标记不能紧贴 ASCII 字母或数字：普通文本里的 PS/2、IPS/144Hz、100Mbps/、
    // S/4HANA、AutoCAD 2025 不是币种证据
    ["PS/2键盘 200元"],
    ["IPS/144Hz显示器 2000元"],
    ["流量 100Mbps/ 30元"],
    ["SAP S/4HANA 订阅 2000元"],
    ["AutoCAD 2025 订阅 1200元"],
    // PEN 与英文单词 pen 同形：不是全大写的 Pen 不算证据，交给模型判断
    ["买了Surface Slim Pen 2，花了700元"],
    ["买了Surface 2 Pen，700元"],
    ["surface pen 2 700元"],
    ["买了2Pencil，700元"],
  ])("falls back to no evidence for %j", (text) => {
    expect(naturalLanguageCurrencyEvidence(text)).toBeNull();
  });

  it("returns null when several foreign currencies compete", () => {
    expect(naturalLanguageCurrencyEvidence("3.99美元和2.99欧元")).toBeNull();
    expect(naturalLanguageCurrencyEvidence("3.99美元和50索尔")).toBeNull();
  });
});

describe("Natural language currency hints", () => {
  it("lists PEN for the model alongside the local whitelist", () => {
    expect(CURRENCY_HINTS).toContain("PEN(秘鲁索尔/秘鲁新索尔/索尔/S/)");
    expect(SUPPORTED_TRANSACTION_CURRENCIES).toContain("PEN");
  });

  // 两份清单各自手写：漏改一边时，一句话识别会用模型拒绝一个汇率表已支持的币种
  it("keeps the whitelist in sync with the currency table", () => {
    expect([...SUPPORTED_TRANSACTION_CURRENCIES].sort()).toEqual(
      [...SUPPORTED_CURRENCIES].sort(),
    );
  });
});
```

- [x] **Step 2: 运行测试，确认失败**

Run: `npx jest src/features/transactions/natural-language/__tests__/currency-evidence.test.ts`
Expected: FAIL —— PEN 命中用例得到 `null`；`3.99美元和50索尔` 仍得到 `"USD"`；hints 用例不满足。

- [x] **Step 3: 最小实现**

`currency-evidence.ts`，把从 `/** 每个币种的可识别标记` 到文件末尾替换为：

```ts
/** 每个币种的可识别标记；顺序即提示词里的展示顺序。
 *  uppercaseOnly：与常用英文单词同形的代码（PEN / pen），字母代码只有全大写才算证据。 */
type MarkerRow = {
  code: string;
  markers: readonly string[];
  uppercaseOnly?: boolean;
};
const MARKER_TABLE: readonly MarkerRow[] = [
  {
    code: 'USD',
    markers: ['美元', '美刀', '美金', '美圆', 'US$', '＄', '$', '刀', 'USD'],
  },
  { code: 'EUR', markers: ['欧元', '欧', '€', 'EUR'] },
  { code: 'GBP', markers: ['英镑', '镑', '£', 'GBP'] },
  { code: 'JPY', markers: ['日元', '日圆', '円', 'JPY'] },
  { code: 'HKD', markers: ['港币', '港元', '港纸', 'HK$', 'HKD'] },
  { code: 'TWD', markers: ['新台币', '台币', 'NT$', 'TWD'] },
  { code: 'KRW', markers: ['韩元', '韩币', '₩', 'KRW'] },
  {
    code: 'SGD',
    markers: ['新加坡元', '新币', '新元', '坡币', 'S$', 'SGD'],
  },
  { code: 'AUD', markers: ['澳元', '澳币', 'A$', 'AUD'] },
  { code: 'CAD', markers: ['加元', '加币', 'C$', 'CAD'] },
  {
    code: 'PEN',
    // S/. 是秘鲁本地的常见写法，S／ 是中文输入法打出的全角斜杠
    markers: ['秘鲁索尔', '秘鲁新索尔', '索尔', 'S/', 'S/.', 'S／', 'PEN'],
    uppercaseOnly: true,
  },
];

const FOREIGN_CODES = MARKER_TABLE.map((row) => row.code);

/** 提示词里的币种清单（代码 + 口语标记提示），供请求组装复用 */
export const CURRENCY_HINTS: readonly string[] = MARKER_TABLE.map(
  ({ code, markers }) => `${code}(${markers.slice(0, 4).join('/')})`,
);

/** 币种白名单（含 CNY），与 lib/money 的符号表同源 */
export const SUPPORTED_TRANSACTION_CURRENCIES: readonly string[] = [
  'CNY',
  ...FOREIGN_CODES,
];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 与金额候选同一套数字字符：ASCII/全角数字、中文数字与十百千万，允许小数
const NUM =
  '[0-9\\uff10-\\uff19\\u96f6\\u3007\\u4e00\\u4e8c\\u4e24\\u4e09\\u56db\\u4e94\\u516d\\u4e03\\u516b\\u4e5d\\u5341\\u767e\\u5343\\u4e07]+(?:[.\\uff0e][0-9\\uff10-\\uff19]+)*';

// 长标记必须排在短标记前：HK$/US$ 要先于 $ 命中，新台币先于台币
const MARKER_TO_CODE = new Map<string, string>();
for (const { code, markers } of MARKER_TABLE) {
  for (const marker of markers) {
    const key = marker.toLowerCase();
    if (!MARKER_TO_CODE.has(key)) MARKER_TO_CODE.set(key, code);
  }
}
/** 只有符号/拉丁代码允许出现在数字前：中文词在数字前多是名词（两把刀30元）。
 *  「S/」「S/.」是符号，含斜杠和点，一并放行 */
const PREFIX_ONLY = /^[A-Za-z.$€£₩＄/／]+$/;

function alternation(keys: readonly string[]): string {
  return [...keys]
    .sort((a, b) => Array.from(b).length - Array.from(a).length)
    .map(escapeRegExp)
    .join('|');
}
const AFTER_ALTERNATION = alternation([...MARKER_TO_CODE.keys()]);
const BEFORE_ALTERNATION = alternation(
  [...MARKER_TO_CODE.keys()].filter((marker) => PREFIX_ONLY.test(marker)),
);

// 数字在前（2.99刀、100 美元）与符号在前（$2.99、HK$300）两种相邻方向。
// 标记的外侧不能紧贴 ASCII 字母（数字）——否则 PS/2、IPS/144Hz、AutoCAD 2025 里的片段会被当成证据；
// 符号在前时数字后也不能紧贴字母（SAP S/4HANA）。
const MARKER_AFTER_NUMBER = new RegExp(
  `${NUM}\\s*(${AFTER_ALTERNATION})(?![A-Za-z])`,
  'giu',
);
const MARKER_BEFORE_NUMBER = new RegExp(
  `(?:^|[^A-Za-z0-9])(${BEFORE_ALTERNATION})\\s*${NUM}(?![A-Za-z])`,
  'giu',
);

/** 必须全大写才算证据的代码 */
const UPPERCASE_ONLY_CODES = new Set(
  MARKER_TABLE.filter((row) => row.uppercaseOnly).map((row) => row.code),
);

/** 命中的标记 → 币种代码；不够格的标记返回 null。 */
function codeOf(marker: string): string | null {
  const code = MARKER_TO_CODE.get(marker.toLowerCase());
  if (!code) return null;
  // 字母代码在 uppercaseOnly 的币种上必须全大写：
  // 「Surface Pen 2」里的 Pen 不是秘鲁索尔，交给模型判断
  if (
    /^[A-Za-z]+$/.test(marker) &&
    UPPERCASE_ONLY_CODES.has(code) &&
    marker !== marker.toUpperCase()
  ) {
    return null;
  }
  return code;
}

export function naturalLanguageCurrencyEvidence(text: string): string | null {
  const found = new Set<string>();
  for (const pattern of [MARKER_AFTER_NUMBER, MARKER_BEFORE_NUMBER]) {
    for (const match of text.matchAll(pattern)) {
      const code = codeOf(match[1]!);
      if (code) found.add(code);
    }
  }
  return found.size === 1 ? [...found][0]! : null;
}
```

`prompts.json` 的 `transactionSystem` 字符串里，把

```text
台币、韩元、新币、澳元、加元等）时必须选对应代码
```

改为

```text
台币、韩元、新币、澳元、加元、秘鲁索尔/索尔/S/等）时必须选对应代码
```

- [x] **Step 4: 运行测试，确认通过**

Run: `npx jest src/features/transactions/natural-language/__tests__/currency-evidence.test.ts`
Expected: PASS（46 个用例）

- [x] **Step 5: 确认 prompts.json 仍是合法 JSON 且包含新标记**

Run: `node -e "const p=require('./src/features/transactions/natural-language/prompts.json');console.log(p.transactionSystem.includes('秘鲁索尔/索尔/S/'))"`
Expected: `true`

---

### Task 3: 修复新浪 / 腾讯汇率源，链式补缺口，每源超时

**Files:**
- Modify: `src/features/currency/__tests__/repository.test.ts`（全文替换）
- Modify: `src/features/currency/repository.ts`（「在线汇率源」注释块到文件末尾，以及文件头部的来源说明）

**Interfaces:**
- Consumes: `SUPPORTED_CURRENCIES`（Task 1 后含 PEN）。
- Produces: `export const SOURCE_TIMEOUT_MS = 10_000`；`fetchLiveRates(): Promise<Record<string, number>>`（签名不变，值为 rateToCNY = 1 外币兑多少 CNY；首个成功的源为主，缺的币种向后补；全部失败抛 `所有汇率源均失败 (…)`）。
- `refreshRates(): Promise<void>` 签名不变，行为有一处变化：这次没拿到的币种沿用缓存里上一次的实时值。`getRates`、`getRatesSync`、`isStale` 不变。

为什么改 `refreshRates`：腾讯没有 KRW、PEN。新浪失效、腾讯可用、补缺口的 open.er-api 又不通时，`fetchLiveRates` 只返回 9 个币种；原样写入会让 KRW、PEN 在读取时回落到 `DEFAULT_RATES`——把上次的真实值换成手写近似值（KRW 差约 6%），而且 `fetchedAt` 已刷新，24 小时内不会重试。

- [x] **Step 1: 写失败的测试**

`src/features/currency/__tests__/repository.test.ts` 全文替换为：

```ts
jest.mock('@/db/settings', () => ({
  getSetting: jest.fn(),
  getSettingSync: jest.fn(),
  setSetting: jest.fn(),
}));

import {
  DEFAULT_RATES,
  SOURCE_TIMEOUT_MS,
  SUPPORTED_CURRENCIES,
  fetchLiveRates,
  getRatesSync,
  isStale,
  refreshRates,
  type RatesCache,
} from '../repository';
import { getSetting, getSettingSync, setSetting } from '@/db/settings';

/** 2026-12-18 实测报文，原样截取（数值字段未改）。 */
const SINA_PAYLOAD = [
  'var hq_str_fx_susdcny="10:56:01,6.7061000000,6.7065000000,6.7061000000,40.0000000000,6.7060000000,6.7095000000,6.7055000000,6.7065000000,在岸人民币,0.0060,0.0004,0.0040,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_seurcny="10:57:29,7.1958,7.1980,7.190000,170,7.187300,7.203600,7.186600,7.1958,欧元兑人民币即期汇率,0.08,0.0058,0.002365,,8.399600,7.158200,,2026-12-18";',
  'var hq_str_fx_sjpycny="10:56:55,0.0415931854,0.0415931854,0.0415249627,1.7428260000,0.0415122067,0.0416684029,0.0414941203,0.0415931854,日元兑人民币,0.1643,0.0001,0.0002,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_shkdcny="10:56:57,0.8561130754,0.8561130754,0.8560178052,6.6726880000,0.8560178052,0.8566411102,0.8559738414,0.8561130754,港元兑人民币,0.0111,0.0001,0.0007,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_sgbpcny="10:56:58,8.5851648352,8.5851648352,8.5800085800,184.1521650000,8.5785365017,8.5918034195,8.5733882030,8.5851648352,英镑兑人民币,0.0601,0.0052,0.0184,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_saudcny="10:56:58,4.3365134432,4.3365134432,4.3252595156,168.7361840000,4.3233895374,4.3383947939,4.3215211755,4.3365134432,澳元兑人民币,0.2602,0.0113,0.0169,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_scadcny="10:56:58,4.6511627907,4.6511627907,4.6446818393,129.6794840000,4.6446818393,4.6554934823,4.6425255339,4.6511627907,加元兑人民币,0.1395,0.0065,0.0130,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_ssgdcny="10:56:57,5.1572975761,5.1572975761,5.1546391753,79.7520660000,5.1546391753,5.1599587203,5.1519835137,5.1572975761,新加坡元兑人民币,0.0516,0.0027,0.0080,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_skrwcny="10:56:57,0.0049932591,0.0049932591,0.0050055061,0.3083810000,0.0050045041,0.0050226017,0.0049917636,0.0049932591,韩元兑人民币,-0.2447,-0.0000,0.0000,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_stwdcny="10:56:55,0.2026794220,0.2026794220,0.2026014020,4.2767220000,0.2025890886,0.2030003451,0.2025726729,0.2026794220,新台币兑人民币,0.0385,0.0001,0.0004,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_spencny="10:56:55,1.9357336431,1.9357336431,1.9357336431,78.7954170000,1.9357336431,1.9409937888,1.9331142471,1.9357336431,秘鲁索尔兑人民币,0.0000,0.0000,0.0079,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
].join('\n');

/** 腾讯没有韩元与秘鲁索尔的报价（实测十余个候选代码均无返回）。 */
const TENCENT_PAYLOAD = [
  'v_fxUSDCNY="310~美元人民币~USDCNY~6.7064~0~20261218105725~6.7052~6.7060~6.7093~6.7053~6.7063~6.7066~0.0012~0.02~0.37~0.64~0.52~0.01~-4.01~7.0422~6.6449~2026-12-18";',
  'v_fxEURCNY="310~欧元人民币~EURCNY~7.1968~0~20261218105729~7.1923~7.1919~7.2037~7.1903~7.1968~7.1972~0.0045~0.06~-0.13~-0.26~-1.63~-6.48~-12.31~8.3912~7.1566~2026-12-18";',
  'v_fxJPYCNY="310~百日元人民币~JPYCNY~4.1506~0~20261218105730~4.1456~4.1456~4.1599~4.1436~4.1508~4.1628~0.0050~0.12~0.40~0.23~-1.21~-3.31~-6.80~4.5665~4.1188~2026-12-18";',
  'v_fxHKDCNY="310~港币人民币~HKDCNY~0.8557~0~20261218105728~0.8558~0.8558~0.8562~0.8556~0.8557~0.8563~-0.0001~-0.01~0.30~0.64~0.58~0.15~-4.65~0.9048~0.8465~2026-12-18";',
  'v_fxGBPCNY="310~英镑人民币~GBPCNY~8.5807~0~20261218105729~8.5770~8.5689~8.5878~8.5656~8.5807~8.5831~0.0037~0.04~-0.59~-0.85~-1.68~-4.20~-8.84~9.6375~8.5254~2026-12-18";',
  'v_fxAUDCNY="310~澳元人民币~AUDCNY~4.3322~0~20261218105729~4.3226~4.3223~4.3338~4.3169~4.3322~4.3372~0.0096~0.22~-0.56~-1.20~-1.82~-9.11~-7.05~4.9543~4.2760~2026-12-18";',
  'v_fxCADCNY="310~加元人民币~CADCNY~4.6504~0~20261218105729~4.6443~4.6442~4.6537~4.6432~4.6504~4.6508~0.0061~0.13~0.09~-0.67~0.01~-2.97~-8.64~5.1567~4.6307~2026-12-18";',
  'v_fxSGDCNY="310~新加坡元人民币~SGDCNY~5.1560~0~20261218105730~5.1538~5.1501~5.1589~5.1501~5.1562~5.1566~0.0022~0.04~0.06~0.21~-0.31~-1.91~-5.12~5.5223~5.1395~2026-12-18";',
  'v_fxTWDCNY="310~新台币人民币~TWDCNY~0.2023~0~20261218105717~0.2023~0.2026~0.2026~0.2023~0.2023~0.2027~0.0000~0.00~0.25~0.40~0.10~-3.67~-8.96~0.2236~0.2009~2026-12-18";',
].join('\n');

/** 腾讯实际覆盖的 9 个币种。 */
const TENCENT_ISOS = ['AUD', 'CAD', 'EUR', 'GBP', 'HKD', 'JPY', 'SGD', 'TWD', 'USD'];

/** 新浪对已失效的旧代码的返回。 */
const SINA_FAILED = 'var hq_str_sys_auth="FAILED";';

/** 新浪失效 → 腾讯可用 → open.er-api 不通：整条链只拿得到腾讯的 9 个币种。 */
const TENCENT_ONLY = [
  { match: /sinajs/, body: SINA_FAILED },
  { match: /qt\.gtimg/, body: TENCENT_PAYLOAD },
  { match: /er-api/, body: '', status: 500 },
];

describe('currency/repository', () => {
  const realFetch = global.fetch;

  beforeEach(() => {
    jest.mocked(getSetting).mockReset();
    (getSettingSync as unknown as jest.Mock).mockReset();
    jest.mocked(setSetting).mockReset();
  });

  afterEach(() => {
    global.fetch = realFetch;
    jest.useRealTimers();
  });

  /** 构造 fetch Response 的最小桩（避免依赖 Node 的 Response 全局）。 */
  function res(body: string, status = 200) {
    return {
      status,
      ok: status >= 200 && status < 300,
      text: async () => body,
      json: async () => JSON.parse(body),
    };
  }

  type Call = { url: string; init: RequestInit | undefined };

  /** 按 URL 路由的 fetch 桩，记录每次调用；未命中的 URL 一律 404。 */
  function stubFetch(routes: { match: RegExp; body: string; status?: number }[]): {
    calls: Call[];
  } {
    const calls: Call[] = [];
    global.fetch = (async (url, init) => {
      calls.push({ url: url.toString(), init });
      const u = url.toString();
      for (const r of routes) {
        if (r.match.test(u)) return res(r.body, r.status ?? 200) as unknown as Response;
      }
      return res('', 404) as unknown as Response;
    }) as typeof fetch;
    return { calls };
  }

  function hosts(calls: Call[]): string[] {
    return calls.map((c) => new URL(c.url).host);
  }

  describe('isStale', () => {
    it('null 视作陈旧', () => {
      expect(isStale(null)).toBe(true);
    });
    it('fetchedAt 缺失视作陈旧', () => {
      expect(isStale({ fetchedAt: null })).toBe(true);
    });
    it('近期未过期', () => {
      expect(isStale({ fetchedAt: Date.now() - 60_000 })).toBe(false);
    });
    it('超过 24h 视作陈旧', () => {
      expect(isStale({ fetchedAt: Date.now() - 25 * 3600_000 })).toBe(true);
    });
  });

  describe('SUPPORTED_CURRENCIES', () => {
    it('含秘鲁索尔（PEN），且带内置兜底汇率', () => {
      expect(SUPPORTED_CURRENCIES).toContain('PEN');
      expect(DEFAULT_RATES.PEN).toBeGreaterThan(0);
    });
  });

  describe('getRatesSync', () => {
    it('缓存写于新增币种之前时，缺的币种用内置兜底值补齐', () => {
      (getSettingSync as unknown as jest.Mock).mockReturnValue({
        fetchedAt: 1,
        rates: { USD: 7 },
      });
      const { rates } = getRatesSync();
      expect(rates.USD).toBe(7);
      expect(rates.PEN).toBe(DEFAULT_RATES.PEN);
    });
  });

  describe('fetchLiveRates（多源链）', () => {
    it('新浪：fx_s 布局取买卖中点，11 个币种齐全且都按 1 外币计，带 Referer，不触达后续源', async () => {
      const { calls } = stubFetch([{ match: /sinajs/, body: SINA_PAYLOAD }]);
      const r = await fetchLiveRates();
      expect(hosts(calls)).toEqual(['hq.sinajs.cn']);
      expect(calls[0]!.init?.headers).toEqual({ Referer: 'https://finance.sina.com.cn/' });
      expect(Object.keys(r).sort()).toEqual(
        SUPPORTED_CURRENCIES.filter((c) => c !== 'CNY').sort(),
      );
      expect(r.USD).toBeCloseTo(6.7063, 6); // (6.7065 + 6.7061) / 2
      expect(r.JPY).toBeCloseTo(0.04155907, 7); // 按 1 日元报价，不 ÷100
      expect(r.KRW).toBeCloseTo(0.00499938, 7);
      expect(r.PEN).toBeCloseTo(1.9357336431, 9);
    });

    it('新浪：买卖价缺失时退回最新价', async () => {
      // 实测报文的顺序是「最新价,买入价,卖出价」；把最新价改掉、买卖价置 0
      const line = SINA_PAYLOAD.split('\n').find((l) => l.includes('fx_spencny'))!;
      stubFetch([
        {
          match: /sinajs/,
          body: line.replace('1.9357336431,1.9357336431,1.9357336431', '1.94,0.0000,0.0000'),
        },
      ]);
      const r = await fetchLiveRates();
      expect(Object.keys(r)).toEqual(['PEN']);
      expect(r.PEN).toBe(1.94);
    });

    it('新浪失效（FAILED）→ 腾讯：~ 布局取买卖中点，不把市场代码 310 当报价，百日元 ÷100', async () => {
      const { calls } = stubFetch([
        { match: /sinajs/, body: SINA_FAILED },
        { match: /qt\.gtimg/, body: TENCENT_PAYLOAD },
        { match: /er-api/, body: JSON.stringify({ rates: { KRW: 200, PEN: 0.516918, USD: 0.148964 } }) },
      ]);
      const r = await fetchLiveRates();
      expect(hosts(calls)).toEqual(['hq.sinajs.cn', 'qt.gtimg.cn', 'open.er-api.com']);
      expect(r.USD).toBeCloseTo(6.7056, 6); // (6.7052 + 6.7060) / 2；旧解析会得到 (310 + 6.7064) / 2
      expect(r.JPY).toBeCloseTo(0.041456, 6); // (4.1456 + 4.1456) / 2 / 100
    });

    it('腾讯：名称乱码或前面多出一个字段都不影响解析（以代码字段定位）', async () => {
      // RN 把 GBK 响应按 UTF-8 解码，中文名称会变成替换符；再往美元那行的名称前塞一个字段
      const garbled = TENCENT_PAYLOAD.replace(/百日元人民币/, '\uFFFD\uFFFD').replace(
        '310~美元人民币~',
        '310~\uFFFD~extra~',
      );
      stubFetch([{ match: /qt\.gtimg/, body: garbled }]);
      const r = await fetchLiveRates();
      expect(r.USD).toBeCloseTo(6.7056, 6);
      expect(r.JPY).toBeCloseTo(0.041456, 6);
    });

    it('腾讯缺的韩元 / 秘鲁索尔由 open.er-api 补齐，且后到的源不覆盖先到的值', async () => {
      stubFetch([
        { match: /sinajs/, body: SINA_FAILED },
        { match: /qt\.gtimg/, body: TENCENT_PAYLOAD },
        { match: /er-api/, body: JSON.stringify({ rates: { KRW: 200, PEN: 0.516918, USD: 0.148964 } }) },
      ]);
      const r = await fetchLiveRates();
      expect(Object.keys(r).sort()).toEqual(
        SUPPORTED_CURRENCIES.filter((c) => c !== 'CNY').sort(),
      );
      expect(r.KRW).toBeCloseTo(1 / 200, 10);
      expect(r.PEN).toBeCloseTo(1 / 0.516918, 6);
      expect(r.USD).not.toBeCloseTo(1 / 0.148964, 3);
    });

    it('补缺口的 open.er-api 失败时保留腾讯的结果，不抛错', async () => {
      stubFetch(TENCENT_ONLY);
      const r = await fetchLiveRates();
      expect(Object.keys(r).sort()).toEqual(TENCENT_ISOS);
    });

    it('先到的源优先：新浪只回了部分币种时，腾讯补齐其余且不覆盖新浪已有的', async () => {
      const partial = SINA_PAYLOAD.split('\n')
        .filter((line) => /fx_susdcny|fx_spencny/.test(line))
        .join('\n');
      const { calls } = stubFetch([
        { match: /sinajs/, body: partial },
        { match: /qt\.gtimg/, body: TENCENT_PAYLOAD },
      ]);
      const r = await fetchLiveRates();
      expect(hosts(calls)).toEqual(['hq.sinajs.cn', 'qt.gtimg.cn', 'open.er-api.com']);
      expect(r.USD).toBeCloseTo(6.7063, 6); // 新浪的值
      expect(r.USD).not.toBeCloseTo(6.7056, 6); // 不是腾讯的值
      expect(r.EUR).toBeCloseTo((7.1923 + 7.1919) / 2, 8);
      expect(r.KRW).toBeUndefined(); // 腾讯没有，open.er-api 这次 404
    });

    it('新浪、腾讯都失败时由 open.er-api 兜底：rates 取倒数得 rateToCNY', async () => {
      stubFetch([{ match: /er-api/, body: JSON.stringify({ rates: { USD: 0.14, EUR: 0.13 } }) }]);
      const r = await fetchLiveRates();
      expect(r.USD).toBeCloseTo(1 / 0.14, 5);
      expect(r.EUR).toBeCloseTo(1 / 0.13, 5);
    });

    it('单个源挂起超过 10 秒即中止并回落到下一个源', async () => {
      jest.useFakeTimers();
      let sinaSignal: AbortSignal | null | undefined;
      global.fetch = (async (url, init) => {
        const u = url.toString();
        if (/sinajs/.test(u)) {
          sinaSignal = init?.signal;
          return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          });
        }
        if (/qt\.gtimg/.test(u)) return res(TENCENT_PAYLOAD) as unknown as Response;
        return res('', 404) as unknown as Response;
      }) as typeof fetch;
      const pending = fetchLiveRates();
      await jest.advanceTimersByTimeAsync(SOURCE_TIMEOUT_MS - 1);
      expect(sinaSignal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      const r = await pending;
      expect(sinaSignal?.aborted).toBe(true);
      expect(r.USD).toBeCloseTo(6.7056, 6);
    });

    it('全部源失败时抛错', async () => {
      stubFetch([{ match: /.*/, body: '', status: 500 }]);
      await expect(fetchLiveRates()).rejects.toThrow(/汇率源/);
    });

    it('源返回 200 但一个币种都解析不出时，错误信息里记下这个源', async () => {
      stubFetch([
        { match: /sinajs/, body: SINA_FAILED },
        { match: /qt\.gtimg/, body: 'v_pv_none_match="1";' },
        { match: /er-api/, body: '{}' },
      ]);
      await expect(fetchLiveRates()).rejects.toThrow(/sina:empty, tencent:empty/);
    });
  });

  describe('refreshRates', () => {
    /** refreshRates 实际写入缓存的值 */
    async function savedCache(): Promise<RatesCache> {
      return jest.mocked(setSetting).mock.calls[0]![1] as RatesCache;
    }

    it('部分成功时，没拿到的币种沿用上次缓存的实时值，而不是退回内置兜底值', async () => {
      // 上次拿到了韩元与秘鲁索尔；这次腾讯没有这两个报价、open.er-api 不通
      jest.mocked(getSetting).mockResolvedValue({
        fetchedAt: 1,
        rates: { USD: 7, KRW: 0.00499, PEN: 1.9365 },
      });
      stubFetch(TENCENT_ONLY);
      await refreshRates();
      const saved = await savedCache();
      expect(saved.rates.USD).toBeCloseTo(6.7056, 6); // 新值不被旧缓存盖住
      expect(saved.rates.KRW).toBe(0.00499);
      expect(saved.rates.PEN).toBe(1.9365);
      expect(saved.fetchedAt).toBeGreaterThan(1);
    });

    it('没有旧缓存时，没拿到的币种不写入（读取时才回落内置兜底值）', async () => {
      jest.mocked(getSetting).mockResolvedValue(null);
      stubFetch(TENCENT_ONLY);
      await refreshRates();
      const saved = await savedCache();
      expect(Object.keys(saved.rates).sort()).toEqual(TENCENT_ISOS);
    });

    it('全部源失败时不写缓存', async () => {
      stubFetch([{ match: /.*/, body: '', status: 500 }]);
      await expect(refreshRates()).rejects.toThrow(/汇率源/);
      expect(setSetting).not.toHaveBeenCalled();
    });
  });
});
```

- [x] **Step 2: 运行测试，确认失败**

Run: `npx jest src/features/currency/__tests__/repository.test.ts`
Expected: FAIL —— `SOURCE_TIMEOUT_MS` 未导出（超时用例抛错）；新浪用例因旧解析不认识 `fx_s` 代码、最终全部 404 而抛错；`refreshRates` 的沿用用例失败（KRW 为 `undefined`）。`getRatesSync`、`全部源失败时不写缓存` 等用例在旧代码上就通过——它们锁的是既有行为。

- [x] **Step 3: 实现**

`repository.ts`，把从 `/* ----------------------------- 在线汇率源` 到文件末尾替换为：

```ts
/* ----------------------------- 在线汇率源（国内优先） -----------------------------
 * fetchLiveRates 按新浪 → 腾讯 → open.er-api 取数：首个成功的源为主，它没覆盖的币种继续向后问
 * （腾讯没有韩元与秘鲁索尔的报价）。日后换源只改这里的表与 parseXxx。
 *
 * 以下代码、字段序号与报价单位均为 2026-12-18 实测结果；响应布局变更时按实测调整各 parseXxx，
 * 或让其解析不到任何币种以回落下一源。响应是 GBK，按 UTF-8 解码后中文名称会乱码，
 * 所以只读数值字段。
 */

/** 单个汇率源的超时。RN 的 OkHttp 客户端不设超时，挂起的源会让整条链无限期等待。 */
export const SOURCE_TIMEOUT_MS = 10_000;

/** 新浪外汇（hq.sinajs.cn，必须带 Referer）：代码 fx_s<币种小写>cny，值逗号分隔。
 *  0=时间 1=最新价 2=买入价 3=卖出价 5=最低 6=最高 7=昨收 8=开盘 9=名称；全部按 1 外币报价。
 *  不带 fx_s 前缀的旧代码（USDCNY 等）已失效，返回 FAILED。 */
const SINA_CODES: Readonly<Record<string, string>> = {
  USD: 'fx_susdcny',
  EUR: 'fx_seurcny',
  JPY: 'fx_sjpycny',
  HKD: 'fx_shkdcny',
  GBP: 'fx_sgbpcny',
  AUD: 'fx_saudcny',
  CAD: 'fx_scadcny',
  SGD: 'fx_ssgdcny',
  KRW: 'fx_skrwcny',
  TWD: 'fx_stwdcny',
  PEN: 'fx_spencny',
};
const SINA_URL = `https://hq.sinajs.cn/list=${Object.values(SINA_CODES).join(',')}`;
const SINA_ISO_BY_CODE = new Map(Object.entries(SINA_CODES).map(([iso, code]) => [code, iso]));

function parseSina(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  const re = /var hq_str_(\w+)="([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const iso = SINA_ISO_BY_CODE.get(m[1]!);
    if (!iso) continue;
    const f = m[2]!.split(',');
    const rate = avg(num(f[2]), num(f[3])) ?? num(f[1]);
    if (rate == null) continue;
    out[iso] = rate;
  }
  return out;
}

/** 腾讯财经外汇（qt.gtimg.cn，无 Referer 要求）：代码 fx<币种>cny，值 `~` 分隔。
 *  市场代码,名称,代码,最新价,?,时间,买入价,卖出价,最高,最低,昨收,开盘。
 *  per 为报价单位：fxJPYCNY 是「百日元人民币」，需 ÷100。腾讯没有韩元与秘鲁索尔的报价。 */
const TENCENT_QUOTES: Readonly<Record<string, { code: string; per: number }>> = {
  USD: { code: 'fxUSDCNY', per: 1 },
  EUR: { code: 'fxEURCNY', per: 1 },
  JPY: { code: 'fxJPYCNY', per: 100 },
  HKD: { code: 'fxHKDCNY', per: 1 },
  GBP: { code: 'fxGBPCNY', per: 1 },
  AUD: { code: 'fxAUDCNY', per: 1 },
  CAD: { code: 'fxCADCNY', per: 1 },
  SGD: { code: 'fxSGDCNY', per: 1 },
  TWD: { code: 'fxTWDCNY', per: 1 },
};
const TENCENT_URL = `https://qt.gtimg.cn/q=${Object.values(TENCENT_QUOTES)
  .map((quote) => quote.code)
  .join(',')}`;
const TENCENT_BY_CODE = new Map(
  Object.entries(TENCENT_QUOTES).map(([iso, quote]) => [quote.code, { iso, per: quote.per }] as const),
);

function parseTencent(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  const re = /v_(fx\w+?)="([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const hit = TENCENT_BY_CODE.get(m[1]!);
    if (!hit) continue;
    const f = m[2]!.split('~');
    // 以报文里的代码字段（不含 fx 前缀，如 USDCNY）为锚点定位，
    // 前面字段数变化不影响后面的索引，市场代码（310）与时间戳也不会被当成报价
    const i = f.indexOf(m[1]!.slice(2));
    if (i < 0) continue;
    const quote = avg(num(f[i + 4]), num(f[i + 5])) ?? num(f[i + 1]);
    if (quote == null) continue;
    out[hit.iso] = quote / hit.per;
  }
  return out;
}

/** open.er-api（境外，JSON，末位兜底）：rates[code] = 外币/1CNY，取倒数得 CNY/1外币。 */
const ERAPI_URL = 'https://open.er-api.com/v6/latest/CNY';

function parseErApi(json: unknown): Record<string, number> {
  const r = (json ?? {}) as { rates?: Record<string, unknown> };
  if (!r.rates) throw new Error('er-api: no rates');
  const out: Record<string, number> = {};
  for (const iso of SUPPORTED_CURRENCIES) {
    if (iso === 'CNY') continue;
    const v = r.rates[iso];
    if (typeof v === 'number' && v > 0) out[iso] = 1 / v;
  }
  return out;
}

/** 发起请求并读完响应体，整体受 SOURCE_TIMEOUT_MS 约束；非 2xx 抛状态码。调用方据此回落到下一个源。 */
async function getText(url: string, init: RequestInit = {}): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SOURCE_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(String(res.status));
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

type RateSource = { name: string; load: () => Promise<Record<string, number>> };

const RATE_SOURCES: readonly RateSource[] = [
  {
    name: 'sina',
    load: async () =>
      parseSina(await getText(SINA_URL, { headers: { Referer: 'https://finance.sina.com.cn/' } })),
  },
  { name: 'tencent', load: async () => parseTencent(await getText(TENCENT_URL)) },
  { name: 'er-api', load: async () => parseErApi(JSON.parse(await getText(ERAPI_URL))) },
];

/**
 * 按国内优先顺序取 rateToCNY（1 外币 = N CNY）：首个成功的源为主，它没覆盖的币种继续向后问。
 * 全部失败、或一个币种都没拿到时抛错（调用方吞掉，不覆盖旧缓存）。
 */
export async function fetchLiveRates(): Promise<Record<string, number>> {
  const tried: string[] = [];
  const merged: Record<string, number> = {};
  for (const source of RATE_SOURCES) {
    const missing = SUPPORTED_CURRENCIES.filter((iso) => iso !== 'CNY' && !(iso in merged));
    if (missing.length === 0) break;
    try {
      const live = await source.load();
      // 200 但一个币种都解析不出（代码失效、布局变了）：同样记下来，否则报错里看不出是谁没给数据
      if (Object.keys(live).length === 0) {
        tried.push(`${source.name}:empty`);
        continue;
      }
      for (const iso of missing) {
        const v = live[iso];
        if (typeof v === 'number' && v > 0) merged[iso] = v;
      }
    } catch (err) {
      tried.push(`${source.name}:${err instanceof Error ? err.message : 'err'}`);
    }
  }
  if (Object.keys(merged).length === 0) throw new Error(`所有汇率源均失败 (${tried.join(', ')})`);
  return merged;
}

/**
 * 拉取最新汇率并写入缓存；失败抛错（调用方吞掉，不覆盖旧缓存）。
 * 这次没拿到的币种沿用缓存里上一次的实时值：腾讯没有韩元与秘鲁索尔的报价，境外兜底源也可能不通，
 * 这时退回 DEFAULT_RATES 会把上次的真实值换成手写的近似值。从未拿到过的币种才在读取时回落 DEFAULT_RATES。
 */
export async function refreshRates(): Promise<void> {
  const live = await fetchLiveRates();
  const previous = (await getSetting<RatesCache>(RATES_KEY))?.rates ?? {};
  const rates: Record<string, number> = {};
  for (const iso of SUPPORTED_CURRENCIES) {
    if (iso === 'CNY') continue;
    const v = live[iso] ?? previous[iso];
    if (typeof v === 'number' && v > 0) rates[iso] = v;
  }
  await setSetting(RATES_KEY, { fetchedAt: Date.now(), rates });
}

/* 私有小工具 */
function num(s: string | undefined): number | null {
  if (s == null) return null;
  const n = Number(s.trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}
function avg(a: number | null, b: number | null): number | null {
  if (a == null || b == null) return null;
  return (a + b) / 2;
}
```

并把文件头部的来源说明（第 7–9 行）改为：

```ts
 * 来源：{@link fetchLiveRates} 按国内优先（新浪 → 腾讯）顺序在线拉取，境外 open.er-api 作末位兜底，
 * 并为前面的源没覆盖的币种补缺；全部失败抛错，调用方保留旧缓存，部分成功时没拿到的币种沿用上次缓存的实时值。
 * 离线首启用 {@link DEFAULT_RATES}，保证表单永远拿得到汇率。
```

两处容易写错的点：

- 腾讯报文里的代码字段不带 `fx` 前缀（`USDCNY`），锚点要用 `m[1]!.slice(2)`。用完整的 `fxUSDCNY` 去找会一个币种都解析不到，然后静默回落到下一个源。
- `refreshRates` 读的是没有合并默认值的原始缓存（`getSetting`），所以沿用的一定是上次的实时值，不会把 `DEFAULT_RATES` 当成旧值写回去。

- [x] **Step 4: 运行测试，确认通过**

Run: `npx jest src/features/currency/__tests__/repository.test.ts`
Expected: PASS（20 个用例）

---

### Task 4: 全量验证

**Files:** 无新增修改（除非验证暴露问题）。

- [x] **Step 1: 类型检查**

Run: `npm run typecheck`
Expected: 无错误输出，退出码 0。

- [x] **Step 2: 全量测试**

Run: `npm test`
Expected: 全部 PASS，无 failed（127 个套件、1999 个用例）。

已知干扰：`src/components/navigation/__tests__/tab-pager.test.tsx` 有与本次无关的既有间歇失败，单跑约五分之一的概率，涉及三条依赖动画时序的用例。如果全量只挂这一个文件，单独重跑确认即可，不要为此改本次改动（数据见「执行记录」）。

- [x] **Step 3: Kotlin 模块编译（原生快捷键盘）**

Run: `cd android && ./gradlew :quick-keypad:compileReleaseKotlin`
Expected: `BUILD SUCCESSFUL`。

- [x] **Step 4: 对真实汇率源做一次对拍**

直接请求三个真实端点核对解析假设：

```bash
curl -s -m 15 -H 'Referer: https://finance.sina.com.cn/' 'https://hq.sinajs.cn/list=fx_spencny' | iconv -f GBK -t UTF-8 | cut -c1-90
curl -s -m 15 'https://qt.gtimg.cn/q=fxUSDCNY,fxJPYCNY,fxPENCNY' | iconv -f GBK -t UTF-8 | cut -c1-90
```
Expected: 新浪返回 `fx_spencny` 一行且数值在 1.9 附近；腾讯返回 `fxUSDCNY`、`fxJPYCNY` 两行，`fxPENCNY` 不返回（与夹具一致）。

Jest 里的 `global.fetch` 是跑在模拟 XMLHttpRequest 上的 RN polyfill，没有真实网络。要验证 `fetchLiveRates` / `refreshRates` 本身，写一个临时测试文件，用 `node:https` 装一个真实网络的 `fetch` 桩（带上调用方的请求头、按 UTF-8 解码、响应 `init.signal` 的中止），跑完即删、不入库。四个场景与期望：

| 场景 | 封锁的源 | 期望 |
|---|---|---|
| A 新浪可用 | 无 | 11 个币种，只请求了 `hq.sinajs.cn` |
| B 新浪不通 | 新浪 | 11 个币种（腾讯 9 个 + open.er-api 补 KRW、PEN） |
| C 只剩腾讯 | 新浪、open.er-api | `refreshRates` 写入 11 个币种，KRW、PEN 等于旧缓存里的值 |
| D 全部不通 | 三个源 | 抛错，信息为 `所有汇率源均失败 (sina:…, tencent:…, er-api:…)` |

---

### Task 5: 提交与发布

- [x] **Step 1: 核对改动范围**

Run: `git status --short && git diff --stat`
Expected: 仅本计划「文件结构」表里的 9 个文件、本计划文档、设计文档；没有 `app.json` / `package.json`。

- [x] **Step 2: 提交文档与功能**

设计文档在评审后有修订（其第 9 节），单独成一个提交，与实现计划分开：

```bash
git add docs/superpowers/plans/2026-12-18-peruvian-sol-rate-feeds-implementation.md
git commit -m "docs: plan Peruvian Sol support and rate-feed repair"
```

```bash
git add docs/superpowers/specs/2026-12-18-peruvian-sol-rate-feeds-design.md
git commit -m "docs: fold review fixes into the Peruvian Sol design"
```

```bash
git add src modules
git commit -m "feat(currency): add Peruvian Sol (PEN) and repair the Sina/Tencent rate feeds"
```

- [ ] **Step 3: 发布前 dry-run**

Run: `npm run release -- --dry-run`
Expected: `version 0.0.17 -> 0.0.18 (versionCode 18)`，`tag v0.0.18 on branch master`，无 "dirty" 报错。

- [ ] **Step 4: 发布**

```bash
npm run release -- --notes "feat(currency): add Peruvian Sol (PEN) and repair the Sina/Tencent rate feeds"
```
Expected: 构建 → `Bumped app.json/package.json to 0.0.18.` → `Pushed commit + tag v0.0.18.` → `Created release …` → `Uploaded finance-tracker-0.0.18.apk`。

- [ ] **Step 5: 核对发布结果**

Run:
```bash
git log --oneline -6
git tag --sort=-v:refname | head -3
ls -la build/release/finance-tracker-0.0.18.apk
```
Expected: HEAD 是 `chore(release): v0.0.18`；最新 tag 是 `v0.0.18`；APK 存在且约 58 MB。

再用发布脚本同一套凭据读 GitHub Release，确认资产已上传：
```bash
node -e "const fs=require('fs'),os=require('os'),path=require('path');const t=JSON.parse(fs.readFileSync(path.join(os.homedir(),'.finance-tracker','credentials.json'),'utf8')).ghToken;fetch('https://api.github.com/repos/BjChacha/finance-tracker/releases/tags/v0.0.18',{headers:{Authorization:'Bearer '+t,Accept:'application/vnd.github+json'}}).then(r=>r.json()).then(j=>console.log(j.tag_name,'prerelease='+j.prerelease,'assets='+(j.assets||[]).map(a=>a.name+' '+(a.size/1e6).toFixed(1)+'MB').join(', '),'body='+JSON.stringify(j.body)))"
```
Expected: `v0.0.18 prerelease=false assets=finance-tracker-0.0.18.apk …MB body="feat(currency): …"`。

- [ ] **Step 6: 核对产物里确实带上了 PEN 与新汇率源**

bundle 在 APK 里的路径是 `assets/index.android.bundle`：

```bash
unzip -p build/release/finance-tracker-0.0.18.apk assets/index.android.bundle | grep -c "fx_spencny"
unzip -p build/release/finance-tracker-0.0.18.apk assets/index.android.bundle | grep -c "秘鲁索尔"
```
Expected: 两个计数都 ≥ 1（v0.0.17 的包里都是 0）。

---

## 执行记录（2026-12-18）

Task 1–3 都先看到测试失败再实现。实现完成后做了一次独立代码评审，结论「修复后可合并」，两条 Important 问题已在提交前修掉，即 Task 2 的两条规则与 Task 3 的 `refreshRates` 沿用；详见设计文档第 9 节。

验证结果：

- `npm run typecheck`：退出码 0。
- `npm test`：127 个套件、1999 个用例全部通过。期间遇到过一次 `tab-pager.test.tsx` 间歇失败。
- `:quick-keypad:compileReleaseKotlin`：`BUILD SUCCESSFUL`。
- 真实网络探针（Task 4 Step 4）：A 48 ms 拿到 11 个币种；B 782 ms 拿到 11 个；C 写入 11 个币种且 KRW、PEN 等于旧缓存值；D 报错列出三个源。

`tab-pager.test.tsx` 的间歇失败与本次改动无关，证据是交替对照：未改动的代码与带本次改动的工作区轮流各跑 30 次，前者失败 7 次，后者失败 5 次；该测试只加载 `tab-pager`、`tab-pager-machine`、`theme/motion`、`lib/after-frames` 和 RN 库，不引用本次改动的任何文件。没有修它，也不在本次范围内。
