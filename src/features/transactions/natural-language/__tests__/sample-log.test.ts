jest.mock("@/db/client", () => ({
  db: { insert: jest.fn() },
}));
jest.mock("@/lib/id", () => ({ newId: () => "sample-id-1" }));

import { db } from "@/db/client";
import { nlRecognitionSamples } from "@/db/schema";
import { combineDateAndTime } from "@/lib/date";
import type { TxInput } from "../../repository";
import type { TransactionFormDraft } from "../../transaction-draft";
import type { ReviewItem, ReviewItemOutcome } from "../review-items";
import {
  buildNLRecognitionSample,
  recordNLRecognitionSample,
  type NLRecognitionSamplePayload,
} from "../sample-log";

function makeDraft(
  overrides: Partial<TransactionFormDraft> = {},
): TransactionFormDraft {
  return {
    type: "expense",
    amountText: "28",
    feeText: "",
    accountId: "acc-cash",
    toAccountId: null,
    categoryId: "cat-food",
    projectId: null,
    dateText: "2026-12-30",
    timeText: "12:00",
    dateSelected: true,
    note: "午饭",
    tags: ["智能"],
    currency: "CNY",
    categorySource: "nl",
    ...overrides,
  };
}

function makeItem(
  key: string,
  overrides: Partial<ReviewItem> = {},
): ReviewItem {
  return {
    key,
    clientTag: `natural-language:${key}`,
    quote: null,
    draft: makeDraft(),
    recognized: { categoryId: "cat-food", accountId: "acc-cash", toAccountId: null },
    rule: null,
    recommended: { categoryId: null, accountId: null, toAccountId: null },
    inferred: { account: false, toAccount: false },
    flags: { dateNeedsConfirmation: false, directionNeedsConfirmation: false },
    ...overrides,
  };
}

function makeInput(overrides: Partial<TxInput> = {}): TxInput {
  return {
    type: "expense",
    amount: 2800,
    fee: 0,
    accountId: "acc-cash",
    toAccountId: null,
    categoryId: "cat-food",
    projectId: null,
    date: combineDateAndTime("2026-12-30", "12:00"),
    note: "午饭",
    tags: ["智能"],
    currency: "CNY",
    categorySource: "nl",
    ...overrides,
  };
}

function makeOutcome(): ReviewItemOutcome {
  return {
    suggestionOffered: false,
    suggestionAccepted: false,
    nlOffered: true,
    nlAccepted: true,
    ruleId: null,
  };
}

function makePayload(
  initialItems: readonly ReviewItem[],
  inputs: readonly TxInput[],
  overrides: Partial<NLRecognitionSamplePayload> = {},
): NLRecognitionSamplePayload {
  return {
    text: "午饭 28",
    parseId: "parse-1",
    initialItems,
    inputs,
    outcomes: inputs.map(() => makeOutcome()),
    keys: inputs.map((_, index) => initialItems[index]?.key ?? `missing:${index}`),
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe("buildNLRecognitionSample", () => {
  it("marks an unchanged direct save as acceptedDirectly", () => {
    const item = makeItem("p:0", { quote: "午饭 28" });
    const sample = buildNLRecognitionSample({
      ...makePayload([item], [makeInput()]),
      id: "sample-1",
      now: new Date(1_700_000_000_000),
    });

    expect(sample.id).toBe("sample-1");
    expect(sample.createdAt).toBe(1_700_000_000_000);
    expect(sample.text).toBe("午饭 28");
    expect(sample.parseId).toBe("parse-1");
    expect(sample.initialItems).toEqual([
      {
        key: "p:0",
        quote: "午饭 28",
        draft: makeDraft(),
        recognized: {
          categoryId: "cat-food",
          accountId: "acc-cash",
          toAccountId: null,
        },
        rule: null,
        recommended: { categoryId: null, accountId: null, toAccountId: null },
        inferred: { account: false, toAccount: false },
        flags: { dateNeedsConfirmation: false, directionNeedsConfirmation: false },
      },
    ]);
    expect(sample.result).toEqual({
      initialCount: 1,
      savedCount: 1,
      acceptedDirectly: true,
      deletedKeys: [],
      entries: [
        {
          key: "p:0",
          input: makeInput(),
          changedFields: [],
          accepted: true,
          categorySource: "nl",
        },
      ],
    });
  });

  it("defaults id and createdAt", () => {
    const before = Date.now();
    const sample = buildNLRecognitionSample(
      makePayload([makeItem("p:0")], [makeInput()]),
    );
    const after = Date.now();

    expect(sample.id).toBe("sample-id-1");
    expect(sample.createdAt).toBeGreaterThanOrEqual(before);
    expect(sample.createdAt).toBeLessThanOrEqual(after);
  });

  it("copies initial data as JSON-safe snapshots with null fields preserved", () => {
    const item = makeItem("p:0", {
      quote: null,
      rule: { ruleId: "rule-1", categoryId: "cat-food" },
      recommended: {
        categoryId: "cat-food",
        accountId: "acc-cash",
        toAccountId: null,
      },
      inferred: { account: true, toAccount: false },
      flags: { dateNeedsConfirmation: true, directionNeedsConfirmation: true },
    });
    const sample = buildNLRecognitionSample(
      makePayload([item], [makeInput()]),
    );

    expect(sample.initialItems[0]).toEqual({
      key: "p:0",
      quote: null,
      draft: makeDraft(),
      recognized: {
        categoryId: "cat-food",
        accountId: "acc-cash",
        toAccountId: null,
      },
      rule: { ruleId: "rule-1", categoryId: "cat-food" },
      recommended: {
        categoryId: "cat-food",
        accountId: "acc-cash",
        toAccountId: null,
      },
      inferred: { account: true, toAccount: false },
      flags: { dateNeedsConfirmation: true, directionNeedsConfirmation: true },
    });
    // 深拷贝：不共享 draft / tags 引用
    expect(sample.initialItems[0]!.draft).not.toBe(item.draft);
    expect(sample.initialItems[0]!.draft.tags).not.toBe(item.draft.tags);
    expect(sample.initialItems[0]!.draft.tags).toEqual(["智能"]);
  });

  it("treats parsed expressions, trimmed notes and parsed fees as unchanged", () => {
    const item = makeItem("p:0", {
      draft: makeDraft({
        type: "transfer",
        amountText: "10+5",
        feeText: "2.5",
        accountId: "acc-a",
        toAccountId: "acc-b",
        projectId: "proj-0",
        note: "  转账  ",
        currency: "USD",
      }),
    });
    const input = makeInput({
      type: "transfer",
      amount: 1500,
      fee: 250,
      accountId: "acc-a",
      toAccountId: "acc-b",
      projectId: "proj-0",
      note: "转账",
      currency: "USD",
    });

    const sample = buildNLRecognitionSample(makePayload([item], [input]));

    expect(sample.result.entries[0]!.changedFields).toEqual([]);
    expect(sample.result.entries[0]!.accepted).toBe(true);
    expect(sample.result.acceptedDirectly).toBe(true);
  });

  it("records every edited field in a stable order and marks the entry unaccepted", () => {
    const item = makeItem("p:0", {
      draft: makeDraft({
        type: "transfer",
        amountText: "10+5",
        feeText: "",
        accountId: "acc-a",
        toAccountId: "acc-b",
        note: "  转账  ",
        currency: "CNY",
      }),
    });
    const input = makeInput({
      type: "income",
      amount: 1600,
      currency: "USD",
      categoryId: "cat-salary",
      accountId: "acc-other",
      toAccountId: "acc-c",
      date: combineDateAndTime("2026-12-31", "08:30"),
      note: "改备注",
      projectId: "proj-1",
      fee: 200,
      categorySource: undefined,
    });

    const sample = buildNLRecognitionSample(makePayload([item], [input]));

    expect(sample.result.entries[0]!.changedFields).toEqual([
      "type",
      "amount",
      "currency",
      "categoryId",
      "accountId",
      "toAccountId",
      "date",
      "note",
      "projectId",
      "fee",
    ]);
    expect(sample.result.entries[0]!.accepted).toBe(false);
    expect(sample.result.entries[0]!.categorySource).toBe("manual");
    expect(sample.result.acceptedDirectly).toBe(false);
  });

  it.each<[string, Partial<TransactionFormDraft>, Partial<TxInput>, string]>([
    ["type", {}, { type: "income" }, "type"],
    ["amount", { amountText: "28" }, { amount: 2900 }, "amount"],
    ["currency", {}, { currency: "USD" }, "currency"],
    ["categoryId", {}, { categoryId: "cat-other" }, "categoryId"],
    ["accountId", {}, { accountId: "acc-other" }, "accountId"],
    ["toAccountId", {}, { toAccountId: "acc-x" }, "toAccountId"],
    [
      "date",
      {},
      { date: combineDateAndTime("2026-12-30", "12:01") },
      "date",
    ],
    ["note", {}, { note: "晚饭" }, "note"],
    ["projectId", {}, { projectId: "proj-1" }, "projectId"],
    ["fee", {}, { fee: 100 }, "fee"],
  ])("detects a %s edit alone", (_name, draftOverride, inputOverride, expected) => {
    const item = makeItem("p:0", { draft: makeDraft(draftOverride) });
    const input = makeInput(inputOverride);
    const sample = buildNLRecognitionSample(makePayload([item], [input]));

    expect(sample.result.entries[0]!.changedFields).toEqual([expected]);
    expect(sample.result.entries[0]!.accepted).toBe(false);
    expect(sample.result.acceptedDirectly).toBe(false);
  });

  it("lists deleted keys in initial order and does not count as acceptedDirectly", () => {
    const items = [
      makeItem("p:0", { draft: makeDraft({ note: "早饭" }) }),
      makeItem("p:1", { quote: "打车" }),
      makeItem("p:2", { draft: makeDraft({ note: "午饭" }) }),
    ];
    const savedInput = makeInput({ note: "午饭" });

    const sample = buildNLRecognitionSample(
      makePayload(items, [savedInput], { keys: ["p:2"] }),
    );

    expect(sample.result.initialCount).toBe(3);
    expect(sample.result.savedCount).toBe(1);
    expect(sample.result.deletedKeys).toEqual(["p:0", "p:1"]);
    expect(sample.result.entries).toHaveLength(1);
    expect(sample.result.entries[0]).toMatchObject({
      key: "p:2",
      changedFields: [],
      accepted: true,
    });
    expect(sample.result.acceptedDirectly).toBe(false);
  });

  it("keeps categorySource from the saved input when present", () => {
    const sample = buildNLRecognitionSample(
      makePayload(
        [makeItem("p:0")],
        [makeInput({ categorySource: "rule" })],
      ),
    );
    expect(sample.result.entries[0]!.categorySource).toBe("rule");
  });

  it("throws when inputs/outcomes/keys are not aligned", () => {
    const item = makeItem("p:0");
    const input = makeInput();
    expect(() =>
      buildNLRecognitionSample(
        makePayload([item], [input], { outcomes: [] }),
      ),
    ).toThrow();
    expect(() =>
      buildNLRecognitionSample(
        makePayload([item], [input], { keys: [] }),
      ),
    ).toThrow();
  });

  it("throws when a saved key is missing from the initial items", () => {
    const item = makeItem("p:0");
    expect(() =>
      buildNLRecognitionSample(
        makePayload([item], [makeInput()], { keys: ["p:9"] }),
      ),
    ).toThrow(/missing/);
  });
});

describe("recordNLRecognitionSample", () => {
  it("inserts the serialized sample row with acceptedDirectly as 0/1", async () => {
    const values = jest.fn().mockResolvedValue(undefined);
    (db.insert as jest.Mock).mockReturnValue({ values });
    const item = makeItem("p:0");
    const sample = buildNLRecognitionSample({
      ...makePayload([item], [makeInput()]),
      id: "sample-1",
      now: new Date(1_700_000_000_000),
    });

    await recordNLRecognitionSample(sample);

    expect(db.insert).toHaveBeenCalledWith(nlRecognitionSamples);
    expect(values).toHaveBeenCalledWith({
      id: "sample-1",
      createdAt: 1_700_000_000_000,
      text: "午饭 28",
      parseId: "parse-1",
      initialJson: JSON.stringify(sample.initialItems),
      resultJson: JSON.stringify(sample.result),
      initialCount: 1,
      savedCount: 1,
      acceptedDirectly: 1,
    });
  });

  it("stores acceptedDirectly=0 when the user edited an item", async () => {
    const values = jest.fn().mockResolvedValue(undefined);
    (db.insert as jest.Mock).mockReturnValue({ values });
    const sample = buildNLRecognitionSample({
      ...makePayload([makeItem("p:0")], [makeInput({ note: "晚饭" })]),
      id: "sample-2",
    });

    await recordNLRecognitionSample(sample);

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ id: "sample-2", acceptedDirectly: 0 }),
    );
  });
});
