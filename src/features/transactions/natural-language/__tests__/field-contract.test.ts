import { createFieldContract } from "../field-contract";
import {
  MAX_INPUT_CHARACTERS,
  buildTransactionRequest,
} from "../requests";
import { parseModelBatchFields, parseModelFields } from "../strict-json";
import type { NaturalLanguageContext } from "../context";

const context: NaturalLanguageContext = {
  now: "2026-10-18T12:00:00+08:00",
  accounts: [],
  categories: [],
};

const semanticContext: NaturalLanguageContext = {
  now: "2026-10-18T12:00:00+08:00",
  accounts: [
    {
      id: "cmb",
      name: "招行信用卡",
      type: "credit_card",
      currency: "PEN",
      active: true,
    },
    {
      id: "bank",
      name: "招商银行储蓄卡",
      type: "bank",
      currency: "CNY",
      active: true,
    },
  ],
  categories: [
    { id: "food", name: "餐饮", type: "expense", parentId: null },
    { id: "transport", name: "交通", type: "expense", parentId: null },
  ],
};

const item = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: "expense",
    amount: null,
    amountCents: null,
    currency: null,
    category: null,
    account: null,
    to_account: null,
    note: null,
    quote: null,
    ...overrides,
  });

describe("Field contract batch decoder", () => {
  it("decodes multiple items, maps ids back, and keeps quote", () => {
    const text = "今天中午去寿司郎吃了 155 元，打车 28 元";
    const contract = createFieldContract(text, semanticContext);
    const decoded = contract.decodeTransactions(
      JSON.stringify({
        transactions: [
          {
            type: "expense",
            amount: "m0",
            amountCents: "15500",
            currency: "cny",
            category: "food",
            account: "招行信用卡",
            to_account: null,
            note: "寿司郎",
            quote: "今天中午去寿司郎吃了 155 元",
          },
          {
            type: "expense",
            amount: null,
            amountCents: "2800",
            currency: "CNY",
            category: "transport",
            account: "招行信用卡",
            to_account: null,
            note: "打车",
            quote: "打车 28 元",
          },
        ],
      }),
    );
    expect(decoded).toEqual([
      {
        type: "expense",
        amount: "m0",
        amountCents: 15500,
        currency: "CNY",
        category: "food",
        account: "cmb",
        to_account: null,
        note: "寿司郎",
        quote: "今天中午去寿司郎吃了 155 元",
      },
      {
        type: "expense",
        amount: null,
        amountCents: 2800,
        currency: "CNY",
        category: "transport",
        account: "cmb",
        to_account: null,
        note: "打车",
        quote: "打车 28 元",
      },
    ]);
  });

  it("drops a quote that is not a substring of the original text", () => {
    const contract = createFieldContract("今天吃饭 30 元", context);
    const decoded = contract.decodeTransactions(
      JSON.stringify({
        transactions: [JSON.parse(item({ quote: "昨天吃饭 30 元" }))],
      }),
    );
    expect(decoded[0].quote).toBeNull();
  });

  it("cleans control characters and trims the quote", () => {
    const text = "今天 吃饭 30 元";
    const contract = createFieldContract(text, context);
    const decoded = contract.decodeTransactions(
      `{"transactions":[{"type":"expense","amountCents":"3000","quote":"  今天\\t吃饭 30 元  "}]}`,
    );
    expect(decoded[0].quote).toBe("今天 吃饭 30 元");
  });

  it("caps the quote at 300 code points", () => {
    const text = "长".repeat(400);
    const contract = createFieldContract(text, context);
    const decoded = contract.decodeTransactions(
      JSON.stringify({
        transactions: [
          { type: "expense", amountCents: "100", quote: text },
        ],
      }),
    );
    expect(Array.from(decoded[0].quote ?? "")).toHaveLength(300);
    expect(decoded[0].quote).toBe("长".repeat(300));
  });

  it("accepts an empty transactions array", () => {
    const contract = createFieldContract("30", context);
    expect(contract.decodeTransactions('{"transactions":[]}')).toEqual([]);
  });

  it("drops items with missing or unknown type, keeping the valid ones", () => {
    const contract = createFieldContract("30", context);
    const decoded = contract.decodeTransactions(
      JSON.stringify({
        transactions: [
          { type: "refund", amountCents: "100" },
          { type: null, amountCents: "200" },
          { category: "food", amountCents: "300" },
          { type: "expense", amountCents: "100", quote: "30" },
        ],
      }),
    );
    expect(decoded).toHaveLength(1);
    expect(decoded[0].amountCents).toBe(100);
  });

  it("accepts only whole cent strings or bare numbers for amountCents", () => {
    const contract = createFieldContract("30", context);
    const cases: [string, number | null][] = [
      // 未给出或显式 null 时按条目证据的唯一金额推导
      ["null", 3000],
      ['"0"', null],
      ['"14.37"', null],
      ['""', null],
      ['"-1437"', null],
      ['"abc"', null],
      ['"1234567890"', null],
      ['"1437"', 1437],
      ["1437", 1437],
    ];
    for (const [wireValue, expected] of cases) {
      const decoded = contract.decodeTransactions(
        `{"transactions":[{"type":"expense","amountCents":${wireValue}}]}`,
      );
      expect(decoded[0].amountCents).toBe(expected);
    }
  });

  it("derives 3000 for absent or null amountCents and keeps explicit invalid values null", () => {
    const contract = createFieldContract("30", context);
    const absent = contract.decodeTransactions(
      '{"transactions":[{"type":"expense"}]}',
    );
    expect(absent[0].amountCents).toBe(3000);
    const explicitNull = contract.decodeTransactions(
      '{"transactions":[{"type":"expense","amountCents":null}]}',
    );
    expect(explicitNull[0].amountCents).toBe(3000);
    for (const invalid of ['"0"', '"-1437"', '"14.37"', '"abc"', '""']) {
      const decoded = contract.decodeTransactions(
        `{"transactions":[{"type":"expense","amountCents":${invalid}}]}`,
      );
      expect(decoded[0].amountCents).toBeNull();
    }
  });

  it("still accepts valid explicit amountCents without falling back to evidence", () => {
    const contract = createFieldContract("30", context);
    const decoded = contract.decodeTransactions(
      '{"transactions":[{"type":"expense","amountCents":"1437"}]}',
    );
    expect(decoded[0].amountCents).toBe(1437);
  });

  it("accepts only whitelisted currency codes", () => {
    const contract = createFieldContract("2.99", context);
    const cases: [string, string | null][] = [
      ['"USD"', "USD"],
      ['"usd"', "USD"],
      ['"HKD"', "HKD"],
      ['"CNY"', "CNY"],
      ["null", null],
      ['"XYZ"', null],
      ['""', null],
    ];
    for (const [wireValue, expected] of cases) {
      const decoded = contract.decodeTransactions(
        `{"transactions":[{"type":"expense","amountCents":"299","currency":${wireValue}}]}`,
      );
      expect(decoded[0].currency).toBe(expected);
    }
  });

  it("derives cents from the unique amount candidate inside the quote", () => {
    const text = "午饭 18 元，公交 2 元";
    const contract = createFieldContract(text, context);
    const decoded = contract.decodeTransactions(
      JSON.stringify({
        transactions: [
          { type: "expense", quote: "午饭 18 元" },
          { type: "expense", quote: "公交 2 元" },
        ],
      }),
    );
    expect(decoded.map((row) => row.amountCents)).toEqual([1800, 200]);
  });

  it("does not derive cents when the evidence has multiple amounts", () => {
    const text = "午饭 18 元，公交 2 元";
    const contract = createFieldContract(text, context);
    const decoded = contract.decodeTransactions(
      JSON.stringify({
        transactions: [
          { type: "expense", quote: text },
          { type: "expense" },
        ],
      }),
    );
    expect(decoded[0].amountCents).toBeNull();
    // quote 缺失时退回全文，全文同样有多个金额，不推导
    expect(decoded[1].amountCents).toBeNull();
  });

  it("derives cents from the full text when quote is absent", () => {
    const contract = createFieldContract("午饭 18 元", context);
    const decoded = contract.decodeTransactions(
      JSON.stringify({ transactions: [{ type: "expense" }] }),
    );
    expect(decoded[0].amountCents).toBe(1800);
  });

  it("keeps only a global candidate id in amount", () => {
    const contract = createFieldContract("30", context);
    const decoded = contract.decodeTransactions(
      '{"transactions":[{"type":"expense","amount":"m9","amountCents":"3000"}]}',
    );
    expect(decoded[0].amount).toBeNull();
    const kept = contract.decodeTransactions(
      '{"transactions":[{"type":"expense","amount":"m0","amountCents":"3000"}]}',
    );
    expect(kept[0].amount).toBe("m0");
  });

  it("keeps only a sanitized refined note", () => {
    const contract = createFieldContract(
      "今天中午去寿司郎吃了155元",
      context,
    );
    const decoded = contract.decodeTransactions(
      JSON.stringify({
        transactions: [
          { type: "expense", note: "  寿司郎 " },
          { type: "expense", note: "   " },
          { type: "expense", note: "a\nb\tc" },
          { type: "expense", note: "字".repeat(40) },
        ],
      }),
    );
    expect(decoded[0].note).toBe("寿司郎");
    expect(decoded[1].note).toBeNull();
    expect(decoded[2].note).toBe("a b c");
    expect(Array.from(decoded[3].note ?? "")).toHaveLength(24);
  });

  it("accepts any active account candidate semantically", () => {
    const contract = createFieldContract(
      "用招商银行信用卡转到招商银行储蓄卡 15 元",
      semanticContext,
    );
    const decoded = contract.decodeTransactions(
      JSON.stringify({
        transactions: [
          {
            type: "transfer",
            account: "招行信用卡",
            to_account: "招商银行储蓄卡",
          },
          {
            type: "transfer",
            account: "招行信用卡",
            to_account: "不存在的账户",
          },
        ],
      }),
    );
    expect(decoded[0].account).toBe("cmb");
    expect(decoded[0].to_account).toBe("bank");
    expect(decoded[1].account).toBe("cmb");
    expect(decoded[1].to_account).toBeNull();
  });

  it("maps unknown category ids to null", () => {
    const contract = createFieldContract("30", semanticContext);
    const decoded = contract.decodeTransactions(
      '{"transactions":[{"type":"expense","category":"invented","account":"invented","amountCents":"3000"}]}',
    );
    expect(decoded[0].category).toBeNull();
    expect(decoded[0].account).toBeNull();
  });
});

describe("Strict batch JSON parser", () => {
  it("accepts 20 items", () => {
    const items = Array.from({ length: 20 }, () => "{}").join(",");
    expect(parseModelBatchFields(`{"transactions":[${items}]}`)).toHaveLength(
      20,
    );
  });

  it("ignores unknown top-level scalar keys", () => {
    expect(
      parseModelBatchFields('{"model":"x","transactions":[]}'),
    ).toEqual([]);
  });

  it("preserves literal separators in strings and safely handles prototype keys", () => {
    expect(
      parseModelBatchFields(
        '{"transactions":[{"value":"a,b:c\\\"d","__proto__":null}]}',
      ),
    ).toEqual([{ value: 'a,b:c"d', ["__proto__"]: null }]);
  });

  it("normalises bare amountCents numbers to their literal text", () => {
    expect(
      parseModelBatchFields(
        '{"transactions":[{"amountCents":1437,"note":null}]}',
      ),
    ).toEqual([{ amountCents: "1437", note: null }]);
  });

  const tooMany = Array.from({ length: 21 }, () => "{}").join(",");
  const tooLarge =
    '{"transactions":[],"padding":"' + "a".repeat(33000) + '"}';

  it.each([
    '{"transactions":[]} trailing',
    "[]",
    '{"foo":"bar"}',
    '{"transactions":{}}',
    '{"transactions":"none"}',
    '{"transactions":[null]}',
    '{"transactions":[{"type":{"nested":null}}]}',
    '{"transactions":[{"tags":[]}]}',
    '{"transactions":[{"type":"expense","type":"income"}]}',
    '{"transactions":[{"\\u0074ype":"income","type":"expense"}]}',
    '{"transactions":[{"type":1}]}',
    '{"transactions":[{"ratio":14.37}]}',
    '{"transactions":[{"type":true}]}',
    '{"transactions":[{"type":"expense"},]}',
    '{"transactions":[{"type":"expense",}]}',
    '{"transactions":[{"type":"bad\nstring"}]}',
    '{"transactions":[],"meta":{"nested":null}}',
    '{"transactions":[],"transactions":[]}',
    `{"transactions":[${tooMany}]}`,
    tooLarge,
  ])("rejects invalid batch responses: %j", (response) => {
    expect(() => parseModelBatchFields(response)).toThrow();
  });
});

// 旧导出仍是单对象解码器，保留给旧单测
describe("Legacy flat JSON parser", () => {
  it.each([
    '{"type":"expense","type":"income"}',
    '{"type":"expense","\\u0074ype":"income"}',
    '{"type":{"nested":null}}',
    '{"type":1}',
    '{"type":true}',
    '{"type":"expense",}',
    '{"type":null} trailing',
    '{"type":"bad\nstring"}',
    "[]",
  ])("rejects invalid flat responses: %s", (response) => {
    expect(() => parseModelFields(response)).toThrow();
  });

  it("preserves literal separators in strings and safely handles prototype keys", () => {
    expect(parseModelFields('{"value":"a,b:c\\\"d","__proto__":null}')).toEqual(
      { value: 'a,b:c"d', ["__proto__"]: null },
    );
  });

  it("normalises bare numbers to their literal text", () => {
    expect(
      parseModelFields('{"amountCents":1437,"note":null}'),
    ).toEqual({ amountCents: "1437", note: null });
    expect(() => parseModelFields('{"ratio":14.37}')).toThrow();
  });
});

describe("Remote request body", () => {
  it("sends candidates with account metadata, disables thinking, and asks for JSON output", () => {
    const body = buildTransactionRequest("30", semanticContext, "deepseek-flash");
    expect(body).toMatchObject({
      model: "deepseek-flash",
      temperature: 0,
      max_tokens: 2048,
      response_format: { type: "json_object" },
      thinking: { type: "disabled" },
    });
    expect(body.messages.map((message) => message.role)).toEqual([
      "system",
      "user",
    ]);
    expect(body.messages[0].content).toContain("候选账户");
    expect(body.messages[0].content).toContain("json");
    expect(body.messages[0].content).toContain(
      '{"id":"招行信用卡","name":"招行信用卡","type":"信用卡","currency":"PEN"}',
    );
    expect(JSON.parse(body.messages[1].content)).toEqual({
      text: "30",
      amount_candidates: [
        expect.objectContaining({ id: "m0", cents: 3000 }),
      ],
    });
  });

  it("falls back to the other account type label when metadata is absent", () => {
    const fallback: NaturalLanguageContext = {
      now: "2026-10-18T12:00:00+08:00",
      accounts: [{ id: "a", name: "现金" }],
      categories: [],
    };
    const body = buildTransactionRequest("30", fallback, "deepseek-flash");
    expect(body.messages[0].content).toContain(
      '{"id":"cash","name":"现金","type":"其他账户"}',
    );
  });

  it("rejects empty input and allows up to 500 characters", () => {
    expect(MAX_INPUT_CHARACTERS).toBe(500);
    expect(() => buildTransactionRequest("   ", context, "deepseek-flash"))
      .toThrow("Expected 1 to 500 characters");
    expect(() =>
      buildTransactionRequest("好".repeat(200), context, "deepseek-flash"),
    ).not.toThrow();
    expect(() =>
      buildTransactionRequest("好".repeat(500), context, "deepseek-flash"),
    ).not.toThrow();
    expect(() =>
      buildTransactionRequest("好".repeat(501), context, "deepseek-flash"),
    ).toThrow("Expected 1 to 500 characters");
  });
});
