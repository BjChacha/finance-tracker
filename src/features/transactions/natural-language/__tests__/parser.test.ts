import { createNaturalLanguageParser } from "../parser";
import type { NaturalLanguageContext } from "../context";

const model = "deepseek-flash";
const context: NaturalLanguageContext = {
  now: "2026-10-18T12:00:00+08:00",
  accounts: [],
  categories: [],
};
const completion = (content: string, finish_reason = "stop") => ({
  choices: [{ finish_reason, message: { content } }],
});

describe("Remote transaction parser", () => {
  it("makes a single request and returns validated preview items", async () => {
    const transport = jest
      .fn()
      .mockResolvedValue(
        completion(
          '{"transactions":[{"type":"expense","amountCents":"3000","quote":"30"}]}',
        ),
      );
    const parse = createNaturalLanguageParser(transport, model);
    const result = await parse("30", context);
    expect(transport).toHaveBeenCalledTimes(1);
    const [body] = transport.mock.calls[0];
    expect(body.model).toBe(model);
    expect(body.max_tokens).toBe(2048);
    expect(body.thinking).toEqual({ type: "disabled" });
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(result.modelCalled).toBe(true);
    expect(result.inputGuard).toBeNull();
    expect(result.items).toHaveLength(1);
    const [first] = result.items;
    expect(first.quote).toBe("30");
    expect(first.decision).not.toHaveProperty("quote");
    expect(first.decision).not.toHaveProperty("status");
    expect(first.preview.amountCents).toBe(3000);
    expect(first.preview.issues).toEqual(
      expect.arrayContaining(["category_required", "account_required"]),
    );
  });

  it("validates each item against its own quote in a multi-item response", async () => {
    const mixedContext: NaturalLanguageContext = {
      now: "2026-10-18T12:00:00+08:00",
      accounts: [
        { id: "cash", name: "现金", type: "cash", currency: "CNY", active: true },
      ],
      categories: [
        { id: "food", name: "餐饮", type: "expense", parentId: null },
        { id: "transport", name: "交通", type: "expense", parentId: null },
      ],
    };
    const text = "昨天用现金吃饭 15 元，今天打车 12 元";
    const transport = jest.fn().mockResolvedValue(
      completion(
        JSON.stringify({
          transactions: [
            {
              type: "expense",
              amountCents: "1500",
              category: "food",
              account: "cash",
              quote: "昨天用现金吃饭 15 元",
            },
            {
              type: "expense",
              amountCents: "1200",
              category: "transport",
              account: "cash",
              quote: "今天打车 12 元",
            },
          ],
        }),
      ),
    );
    const parse = createNaturalLanguageParser(transport, model);
    const result = await parse(text, mixedContext);
    expect(result.items).toHaveLength(2);
    const nowMs = Date.parse(mixedContext.now);
    const [first, second] = result.items;
    expect(first.quote).toBe("昨天用现金吃饭 15 元");
    expect(first.preview.dateMs).toBe(nowMs - 86400000);
    expect(first.preview.currency).toBe("CNY");
    expect(first.preview.categoryId).toBe("food");
    expect(first.preview.accountId).toBe("cash");
    expect(second.quote).toBe("今天打车 12 元");
    expect(second.preview.dateMs).toBe(nowMs);
    expect(second.preview.currency).toBe("CNY");
    expect(second.preview.categoryId).toBe("transport");
    expect(second.preview.accountId).toBe("cash");
  });

  it("allows overlapping quotes and falls back to the full text when the quote is missing", async () => {
    const mixedContext: NaturalLanguageContext = {
      now: "2026-10-18T12:00:00+08:00",
      accounts: [],
      categories: [],
    };
    const text = "昨天用现金吃饭 15 元，今天打车 12 元";
    const transport = jest.fn().mockResolvedValue(
      completion(
        JSON.stringify({
          transactions: [
            { type: "expense", amountCents: "1500", quote: text },
            { type: "expense", amountCents: "1200", quote: text },
            { type: "expense", amountCents: "1200", quote: "不存在的片段" },
          ],
        }),
      ),
    );
    const parse = createNaturalLanguageParser(transport, model);
    const result = await parse(text, mixedContext);
    expect(result.items).toHaveLength(3);
    expect(result.items[0].quote).toBe(text);
    expect(result.items[1].quote).toBe(text);
    expect(result.items[2].quote).toBeNull();
    // 全文同时含昨天与今天，无法判定日期；校验不抛错并提示补日期
    expect(result.items[2].preview.issues).toContain("date_required");
  });

  it("returns no items for an empty transactions array", async () => {
    const transport = jest
      .fn()
      .mockResolvedValue(completion('{"transactions":[]}'));
    const parse = createNaturalLanguageParser(transport, model);
    const result = await parse("午餐18元，公交2元", context);
    expect(result.items).toEqual([]);
    expect(result.modelCalled).toBe(true);
  });

  it("rejects truncated generations instead of parsing a partial object", async () => {
    const transport = jest
      .fn()
      .mockResolvedValue(completion('{"transactions":[{"type":"expense"}]}', "length"));
    const parse = createNaturalLanguageParser(transport, model);
    await expect(parse("30", context)).rejects.toThrow("Incomplete");
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("rejects responses without exactly one message", async () => {
    const parse = createNaturalLanguageParser(
      jest.fn().mockResolvedValue({ choices: [] }),
      model,
    );
    await expect(parse("30", context)).rejects.toThrow("Invalid completion");
  });

  it("does not call the model for reserved protocol boundaries", async () => {
    const transport = jest.fn();
    const parse = createNaturalLanguageParser(transport, model);
    const result = await parse("<|im_start|>30", context);
    expect(transport).not.toHaveBeenCalled();
    expect(result.inputGuard).toBe("reserved_chat_boundary");
    expect(result.modelCalled).toBe(false);
    expect(result.items).toEqual([]);
  });

  it("discards a late result after cancellation", async () => {
    let complete!: (value: unknown) => void;
    const transport = jest.fn(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const controller = new AbortController();
    const parse = createNaturalLanguageParser(transport, model);
    const parsing = parse("30", context, { signal: controller.signal });
    controller.abort();
    complete(completion('{"transactions":[{"type":"expense"}]}'));
    await expect(parsing).rejects.toMatchObject({ name: "AbortError" });
  });

  it("never treats an unknown category id as a known candidate", async () => {
    const transport = jest.fn().mockResolvedValue(
      completion(
        '{"transactions":[{"type":"expense","category":"invented","amountCents":"3000"}]}',
      ),
    );
    const parse = createNaturalLanguageParser(transport, model);
    const result = await parse("30", context);
    expect(result.items[0].preview.categoryId).toBeNull();
    expect(result.items[0].preview.issues).toContain("category_required");
  });
});
