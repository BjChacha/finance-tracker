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
