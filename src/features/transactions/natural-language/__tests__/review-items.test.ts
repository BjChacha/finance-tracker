import { dayjs } from "@/lib/date";
import type { MatchableRule } from "@/features/rules/model";
import {
  buildBaseline,
  type BaselineRow,
} from "@/features/suggestions/model";
import { SMART_TAG } from "../../tags";
import {
  buildReviewItems,
  buildReviewSave,
  reviewItemIssues,
  type BuildReviewItemsInput,
  type ReviewItem,
} from "../review-items";
import type { NaturalLanguageContext } from "../context";
import type { FieldDecision } from "../validation";
import { validateNaturalLanguageDecision } from "../validation";
import type { NaturalLanguageParsedItem } from "../parser";

const NOW = new Date(2026, 6, 12, 10, 30);

const context: NaturalLanguageContext = {
  now: NOW.toISOString(),
  accounts: [
    { id: "a", name: "微信" },
    { id: "b", name: "银行卡" },
    { id: "c", name: "信用卡" },
    { id: "wechat", name: "微信钱包" },
    { id: "alipay", name: "支付宝" },
  ],
  categories: [
    { id: "food", name: "餐饮", type: "expense", parentId: null },
    { id: "shopping", name: "购物", type: "expense", parentId: null },
    { id: "salary", name: "工资", type: "income", parentId: null },
    { id: "repay", name: "还款", type: "transfer", parentId: null },
    { id: "old", name: "旧分类", type: "expense", parentId: null, archived: true },
  ],
};

const ROW_DATE = new Date(2026, 6, 11, 12).getTime();

function makeRow(overrides: Partial<BaselineRow> = {}): BaselineRow {
  return {
    type: "expense",
    categoryId: "food",
    accountId: "a",
    toAccountId: null,
    amount: 3000,
    currency: "CNY",
    dateKey: "2026-07-11",
    date: ROW_DATE,
    ...overrides,
  };
}

function repeated(count: number, overrides: Partial<BaselineRow> = {}) {
  return Array.from({ length: count }, () => makeRow(overrides));
}

function parsed(
  text: string,
  decision: Partial<FieldDecision>,
  quote: string | null = null,
): NaturalLanguageParsedItem {
  const full: FieldDecision = {
    type: "expense",
    amount: null,
    amountCents: 3000,
    currency: null,
    category: null,
    account: null,
    to_account: null,
    note: null,
    ...decision,
  };
  return {
    decision: full,
    quote,
    preview: validateNaturalLanguageDecision(text, context, full),
  };
}

type RuleFixture = MatchableRule & { id: string; categoryId: string };

function makeRule(overrides: Partial<RuleFixture> = {}): RuleFixture {
  return {
    id: "r1",
    enabled: 1,
    keyword: "午饭",
    matchType: "expense",
    amountMin: null,
    amountMax: null,
    categoryId: "food",
    ...overrides,
  };
}

function build(
  items: NaturalLanguageParsedItem[],
  overrides: Partial<Omit<BuildReviewItemsInput, "items">> = {},
): ReviewItem[] {
  return buildReviewItems({
    items,
    context,
    baseline: buildBaseline([]),
    rules: [],
    parseId: "parse-1",
    now: NOW,
    rates: {},
    ...overrides,
  });
}

describe("buildReviewItems", () => {
  it("保留识别分类/账户，语义推断账户标记 inferred.account 且来源为 nl", () => {
    const [item] = build([
      parsed("午饭 30", { category: "food", account: "a", note: "午饭" }),
    ]);
    expect(item).toBeDefined();
    expect(item!.recognized).toEqual({
      categoryId: "food",
      accountId: "a",
      toAccountId: null,
    });
    expect(item!.inferred).toEqual({ account: true, toAccount: false });
    expect(item!.rule).toBeNull();
    expect(item!.recommended).toEqual({
      categoryId: null,
      accountId: null,
      toAccountId: null,
    });
    expect(item!.flags).toEqual({
      dateNeedsConfirmation: false,
      directionNeedsConfirmation: false,
    });
    expect(item!.draft).toMatchObject({
      type: "expense",
      amountText: "30.00",
      feeText: "",
      accountId: "a",
      toAccountId: null,
      categoryId: "food",
      projectId: null,
      dateText: dayjs(NOW).format("YYYY-MM-DD"),
      timeText: dayjs(NOW).format("HH:mm"),
      dateSelected: true,
      note: "午饭",
      tags: [SMART_TAG],
      currency: "CNY",
      categorySource: "nl",
    });
  });

  it("被 account_confirmation_required 清空的账户由推荐补上并标记 recommended", () => {
    const [item] = build(
      [
        parsed("忘了哪张卡 午饭 30", {
          category: "food",
          account: "a",
          note: "午饭",
        }),
      ],
      {
        baseline: buildBaseline(
          repeated(5, { categoryId: "food", accountId: "b" }),
        ),
      },
    );
    expect(item!.recognized.accountId).toBeNull();
    expect(item!.inferred.account).toBe(false);
    expect(item!.draft.accountId).toBe("b");
    expect(item!.recommended.accountId).toBe("b");
    expect(item!.draft.categorySource).toBe("nl");
  });

  it("被清空的账户无推荐时保持为空", () => {
    const [item] = build([
      parsed("忘了哪张卡 午饭 30", {
        category: "food",
        account: "a",
        note: "午饭",
      }),
    ]);
    expect(item!.recognized.accountId).toBeNull();
    expect(item!.draft.accountId).toBeNull();
    expect(item!.recommended.accountId).toBeNull();
    expect(reviewItemIssues(item!)).toEqual(["account_required"]);
  });

  it("缺分类且 note 命中规则时规则优先并记录 ruleId，推荐不生效", () => {
    const [item] = build(
      [parsed("午饭 30", { category: null, account: "a", note: "午饭" })],
      {
        rules: [makeRule()],
        // 若误用基线推荐，会把分类填成 shopping
        baseline: buildBaseline(
          repeated(5, { categoryId: "shopping", accountId: "a" }),
        ),
      },
    );
    expect(item!.recognized.categoryId).toBeNull();
    expect(item!.rule).toEqual({ ruleId: "r1", categoryId: "food" });
    expect(item!.draft.categoryId).toBe("food");
    expect(item!.draft.categorySource).toBe("rule");
    expect(item!.recommended.categoryId).toBeNull();
    expect(item!.inferred.account).toBe(true);
  });

  it.each([
    ["归档分类", makeRule({ id: "r-old", categoryId: "old" })],
    ["类型不一致分类", makeRule({ id: "r-income", categoryId: "salary", matchType: null })],
    ["不在上下文中的分类", makeRule({ id: "r-missing", categoryId: "ghost" })],
  ])("规则命中但分类无效（%s）时忽略规则并回退推荐", (_label, rule) => {
    const [item] = build(
      [parsed("午饭 30", { category: null, account: "a", note: "午饭" })],
      {
        rules: [rule],
        baseline: buildBaseline(
          repeated(5, { categoryId: "food", accountId: "a" }),
        ),
      },
    );
    expect(item!.rule).toBeNull();
    expect(item!.draft.categoryId).toBe("food");
    expect(item!.draft.categorySource).toBe("suggestion");
    expect(item!.recommended.categoryId).toBe("food");
  });

  it("缺分类/账户 + 基线推荐时填入并标记 recommended", () => {
    const [item] = build(
      [parsed("午饭花了30", { category: null, account: null, note: "午饭" })],
      {
        baseline: buildBaseline(
          repeated(5, { categoryId: "food", accountId: "a" }),
        ),
      },
    );
    expect(item!.draft.categoryId).toBe("food");
    expect(item!.draft.accountId).toBe("a");
    expect(item!.draft.categorySource).toBe("suggestion");
    expect(item!.recommended).toEqual({
      categoryId: "food",
      accountId: "a",
      toAccountId: null,
    });
    expect(item!.inferred).toEqual({ account: false, toAccount: false });
  });

  it("无基线时缺分类/账户保持为空且来源 null", () => {
    const [item] = build([
      parsed("午饭花了30", { category: null, account: null, note: "午饭" }),
    ]);
    expect(item!.draft.categoryId).toBeNull();
    expect(item!.draft.accountId).toBeNull();
    expect(item!.draft.categorySource).toBeNull();
    expect(item!.recommended).toEqual({
      categoryId: null,
      accountId: null,
      toAccountId: null,
    });
  });

  it("dateMs===null 时标记待确认且 dateSelected=false，日期时间取 now", () => {
    const [item] = build([
      parsed("上周五 午饭 30", {
        category: "food",
        account: "a",
        note: "午饭",
      }),
    ]);
    expect(item!.flags.dateNeedsConfirmation).toBe(true);
    expect(item!.draft.dateSelected).toBe(false);
    expect(item!.draft.dateText).toBe(dayjs(NOW).format("YYYY-MM-DD"));
    expect(item!.draft.timeText).toBe(dayjs(NOW).format("HH:mm"));
    expect(reviewItemIssues(item!)).toEqual(["date_confirmation_required"]);
  });

  it("dateMs 存在时已确认，日期时间取 dateMs 而非 now", () => {
    const [item] = build([
      parsed("昨天晚上 午饭 30", {
        category: "food",
        account: "a",
        note: "午饭",
      }),
    ]);
    expect(item!.flags.dateNeedsConfirmation).toBe(false);
    expect(item!.draft.dateSelected).toBe(true);
    expect(item!.draft.dateText).toBe(
      dayjs(NOW).subtract(1, "day").format("YYYY-MM-DD"),
    );
    expect(item!.draft.timeText).toBe("20:00");
  });

  it("转账方向未验证只置提示标记，不清空账户", () => {
    const [item] = build([
      parsed("转账 15", {
        type: "transfer",
        category: "repay",
        account: "a",
        to_account: "b",
        amountCents: 1500,
      }),
    ]);
    expect(item!.flags.directionNeedsConfirmation).toBe(true);
    expect(item!.recognized.accountId).toBe("a");
    expect(item!.recognized.toAccountId).toBe("b");
    expect(item!.draft.accountId).toBe("a");
    expect(item!.draft.toAccountId).toBe("b");
    expect(item!.inferred).toEqual({ account: true, toAccount: true });
  });

  it("转账两账户相同时清空两个账户并保留分类", () => {
    const [item] = build([
      parsed("转账 15", {
        type: "transfer",
        category: "repay",
        account: "a",
        to_account: "a",
        amountCents: 1500,
      }),
    ]);
    expect(item!.recognized).toEqual({
      categoryId: "repay",
      accountId: null,
      toAccountId: null,
    });
    expect(item!.draft.accountId).toBeNull();
    expect(item!.draft.toAccountId).toBeNull();
    expect(item!.inferred).toEqual({ account: false, toAccount: false });
    expect(reviewItemIssues(item!)).toEqual([
      "destination_required",
      "account_required",
    ]);
  });

  it("分类类型不匹配时清空识别分类", () => {
    const [item] = build([
      parsed("午饭 30", {
        category: "salary",
        account: "a",
        amountCents: 1500,
      }),
    ]);
    expect(item!.recognized.categoryId).toBeNull();
    expect(item!.draft.categoryId).toBeNull();
    expect(item!.draft.categorySource).toBeNull();
  });

  it("固定分类时账户推荐按该分类条件化", () => {
    const rows = [
      ...repeated(5, { categoryId: "food", accountId: "wechat", amount: 1500 }),
      makeRow({ categoryId: "food", accountId: "alipay", amount: 1500 }),
      makeRow({ categoryId: "shopping", accountId: "alipay", amount: 1500 }),
    ];
    const [item] = build(
      [
        parsed("忘了哪张卡 购物 15", {
          category: "shopping",
          account: "wechat",
          amountCents: 1500,
        }),
      ],
      { baseline: buildBaseline(rows) },
    );
    expect(item!.recognized.categoryId).toBe("shopping");
    expect(item!.recognized.accountId).toBeNull();
    expect(item!.draft.categoryId).toBe("shopping");
    expect(item!.draft.accountId).toBe("alipay");
    expect(item!.recommended.accountId).toBe("alipay");
    expect(item!.recommended.categoryId).toBeNull();
    expect(item!.draft.categorySource).toBe("nl");
  });

  it("丢弃 type===null 条目但保留原下标生成 key/clientTag，并保留 quote", () => {
    const items = [
      parsed("没写类型", { type: null, category: "food", account: "a" }),
      parsed(
        "午饭 30",
        { category: "food", account: "a", note: "午饭" },
        "午饭 30",
      ),
    ];
    const result = build(items, { parseId: "batch-7" });
    expect(result).toHaveLength(1);
    expect(result[0]!.key).toBe("batch-7:1");
    expect(result[0]!.clientTag).toBe("natural-language:batch-7:1");
    expect(result[0]!.quote).toBe("午饭 30");
  });

  it("外币按汇率换算为本位币分后参与推荐", () => {
    const rows = [
      ...repeated(5, { categoryId: "food", accountId: "a", amount: 5790 }),
      ...repeated(5, { categoryId: "shopping", accountId: "a", amount: 3000 }),
    ];
    const [item] = build(
      [parsed("午饭 30", { currency: "PEN", account: "a", note: "午饭" })],
      {
        baseline: buildBaseline(rows),
        rates: { PEN: 1.93 },
      },
    );
    expect(item!.draft.currency).toBe("PEN");
    expect(item!.draft.categoryId).toBe("food");
    expect(item!.recommended.categoryId).toBe("food");
    expect(item!.draft.categorySource).toBe("suggestion");
  });
});

describe("reviewItemIssues", () => {
  function completeItem(): ReviewItem {
    return build([
      parsed("午饭 30", { category: "food", account: "a", note: "午饭" }),
    ])[0]!;
  }

  function withDraft(
    base: ReviewItem,
    draft: Partial<ReviewItem["draft"]>,
    flags: Partial<ReviewItem["flags"]> = {},
  ): ReviewItem {
    return {
      ...base,
      draft: { ...base.draft, ...draft },
      flags: { ...base.flags, ...flags },
    };
  }

  it("完整条目无阻塞项", () => {
    expect(reviewItemIssues(completeItem())).toEqual([]);
  });

  it("金额缺失映射为 amount_required", () => {
    expect(reviewItemIssues(withDraft(completeItem(), { amountText: "" }))).toEqual([
      "amount_required",
    ]);
  });

  it("分类缺失映射为 category_required", () => {
    expect(reviewItemIssues(withDraft(completeItem(), { categoryId: null }))).toEqual([
      "category_required",
    ]);
  });

  it("付款账户缺失映射为 account_required", () => {
    expect(reviewItemIssues(withDraft(completeItem(), { accountId: null }))).toEqual([
      "account_required",
    ]);
  });

  it("转账缺转入账户映射为 destination_required", () => {
    const item = withDraft(completeItem(), {
      type: "transfer",
      categoryId: "repay",
      toAccountId: null,
    });
    expect(reviewItemIssues(item)).toEqual(["destination_required"]);
  });

  it("转账两端账户都缺时按固定顺序分别报告 destination_required 和 account_required", () => {
    const item = withDraft(completeItem(), {
      type: "transfer",
      categoryId: "repay",
      accountId: null,
      toAccountId: null,
    });
    expect(reviewItemIssues(item)).toEqual([
      "destination_required",
      "account_required",
    ]);
  });

  it("转账两账户相同映射为 same_transfer_account", () => {
    const item = withDraft(completeItem(), {
      type: "transfer",
      categoryId: "repay",
      toAccountId: "a",
    });
    expect(reviewItemIssues(item)).toEqual(["same_transfer_account"]);
  });

  it("转账手续费非法映射为 invalid_fee", () => {
    const item = withDraft(completeItem(), {
      type: "transfer",
      categoryId: "repay",
      toAccountId: "b",
      feeText: "abc",
    });
    expect(reviewItemIssues(item)).toEqual(["invalid_fee"]);
  });

  it("日期非法映射为 invalid_date", () => {
    expect(
      reviewItemIssues(withDraft(completeItem(), { dateText: "bad" })),
    ).toEqual(["invalid_date"]);
  });

  it("日期待确认未选日期时按固定顺序排在其它阻塞项之前", () => {
    const base = completeItem();
    expect(
      reviewItemIssues(
        withDraft(
          base,
          { amountText: "", dateSelected: false },
          { dateNeedsConfirmation: true },
        ),
      ),
    ).toEqual(["date_confirmation_required", "amount_required"]);
    expect(
      reviewItemIssues(
        withDraft(
          base,
          { categoryId: null, dateSelected: false },
          { dateNeedsConfirmation: true },
        ),
      ),
    ).toEqual(["date_confirmation_required", "category_required"]);
  });

  it("日期待确认但已实际选过日期时不阻塞", () => {
    expect(
      reviewItemIssues(
        withDraft(
          completeItem(),
          { dateSelected: true },
          { dateNeedsConfirmation: true },
        ),
      ),
    ).toEqual([]);
  });
});

describe("buildReviewSave", () => {
  const base = () =>
    build([
      parsed("午饭 30", { category: "food", account: "a", note: "午饭" }),
    ])[0]!;

  it("产出 inputs/outcomes：nl 来源", () => {
    const item = base();
    const result = buildReviewSave([item], {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.inputs).toHaveLength(1);
    expect(result.inputs[0]).toMatchObject({
      type: "expense",
      amount: 3000,
      accountId: "a",
      categoryId: "food",
      note: "午饭",
      tags: [SMART_TAG],
      clientTag: item.clientTag,
      categorySource: "nl",
      exchangeRate: 1_000_000,
    });
    expect(result.outcomes).toEqual([
      {
        suggestionOffered: false,
        suggestionAccepted: false,
        nlOffered: true,
        nlAccepted: true,
        ruleId: null,
      },
    ]);
  });

  it("规则来源", () => {
    const item = build(
      [parsed("午饭 30", { category: null, account: "a", note: "午饭" })],
      { rules: [makeRule()] },
    )[0]!;
    const result = buildReviewSave([item], {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.inputs[0]!.categorySource).toBe("rule");
    expect(result.inputs[0]!.categoryId).toBe("food");
    expect(result.outcomes).toEqual([
      {
        suggestionOffered: false,
        suggestionAccepted: false,
        nlOffered: false,
        nlAccepted: false,
        ruleId: "r1",
      },
    ]);
  });

  it("推荐来源", () => {
    const item = build(
      [parsed("午饭花了30", { category: null, account: null, note: "午饭" })],
      {
        baseline: buildBaseline(
          repeated(5, { categoryId: "food", accountId: "a" }),
        ),
      },
    )[0]!;
    const result = buildReviewSave([item], {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.inputs[0]!.categorySource).toBe("suggestion");
    expect(result.outcomes).toEqual([
      {
        suggestionOffered: true,
        suggestionAccepted: true,
        nlOffered: false,
        nlAccepted: false,
        ruleId: null,
      },
    ]);
  });

  it("用户改成其它分类时为 manual，且沿用草稿 tags", () => {
    const baseItem = base();
    const item: ReviewItem = {
      ...baseItem,
      draft: {
        ...baseItem.draft,
        categoryId: "shopping",
        tags: [SMART_TAG, "核对"],
      },
    };
    const result = buildReviewSave([item], {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.inputs[0]).toMatchObject({
      categoryId: "shopping",
      categorySource: "manual",
      tags: [SMART_TAG, "核对"],
      clientTag: item.clientTag,
    });
    expect(result.outcomes).toEqual([
      {
        suggestionOffered: false,
        suggestionAccepted: false,
        nlOffered: true,
        nlAccepted: false,
        ruleId: null,
      },
    ]);
  });

  it("外币条目按汇率解析结果写入 exchangeRate", () => {
    const item = build([
      parsed("午饭 30", {
        currency: "PEN",
        category: "food",
        account: "a",
        note: "午饭",
      }),
    ])[0]!;
    const result = buildReviewSave([item], { PEN: 1.93 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.inputs[0]!.exchangeRate).toBe(1_930_000);
    expect(result.inputs[0]!.currency).toBe("PEN");
  });

  it("未确认日期时返回 date_confirmation_required", () => {
    const item = build([
      parsed("上周五 午饭 30", {
        category: "food",
        account: "a",
        note: "午饭",
      }),
    ])[0]!;
    expect(buildReviewSave([item], {})).toEqual({
      ok: false,
      key: item.key,
      error: "date_confirmation_required",
    });
  });

  it("已实际选日期后日期确认不再阻塞保存", () => {
    const item: ReviewItem = {
      ...build([
        parsed("上周五 午饭 30", {
          category: "food",
          account: "a",
          note: "午饭",
        }),
      ])[0]!,
    };
    item.draft = { ...item.draft, dateSelected: true };
    const result = buildReviewSave([item], {});
    expect(result.ok).toBe(true);
  });

  it("存在校验错误时返回对应 TransactionValidationError 与 key", () => {
    const item = base();
    const invalid: ReviewItem = {
      ...item,
      draft: { ...item.draft, amountText: "" },
    };
    expect(buildReviewSave([item, invalid], {})).toEqual({
      ok: false,
      key: invalid.key,
      error: "invalidAmount",
    });
  });
});

describe("活跃项目确定性预选", () => {
  const project = {
    id: "p-yunnan",
    name: "云南旅行",
    status: "active" as const,
    archived: 0,
    startDateKey: "2026-07-01",
    endDateKey: "2026-07-20",
    dominantCurrency: "CNY",
    latestDateKey: null,
    maxDateKey: null,
  };

  it("日期落在项目周期内即预选 projectId，并在保存时透传", () => {
    const [item] = build(
      [parsed("午饭 30", { category: "food", account: "a", note: "午饭" })],
      { activeProjects: [project] },
    );
    expect(item!.draft.projectId).toBe("p-yunnan");
    const saved = buildReviewSave([item!], {});
    expect(saved.ok).toBe(true);
    if (saved.ok) expect(saved.inputs[0]!.projectId).toBe("p-yunnan");
  });

  it("备注包含项目名也会预选；无活跃项目时保持 null", () => {
    const [byNote] = build(
      [parsed("云南旅行 30", { category: "food", account: "a", note: "云南旅行酒店" })],
      { activeProjects: [{ ...project, startDateKey: null, endDateKey: null }] },
    );
    expect(byNote!.draft.projectId).toBe("p-yunnan");
    const [none] = build([
      parsed("午饭 30", { category: "food", account: "a", note: "午饭" }),
    ]);
    expect(none!.draft.projectId).toBeNull();
  });
});
