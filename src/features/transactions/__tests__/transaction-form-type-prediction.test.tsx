import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { createRef } from "react";
import { useAccountBalances } from "@/features/accounts";
import { useCategoryTree } from "@/features/categories";
import { useRuleSuggestion } from "@/features/rules";
import { recordSuggestionCorrection } from "@/features/rules/stats";
import { useTransactionSuggestion } from "@/features/suggestions";
import { showDialog } from "@/components/dialog";
import { zh } from "@/i18n/zh";
import {
  TransactionForm,
  type TransactionFormHandle,
} from "../components/TransactionForm";

jest.mock("react-native-reanimated", () => {
  const actual = jest.requireActual("react-native-reanimated");
  return {
    ...actual,
    __esModule: true,
    default: actual.default,
    withTiming: <T,>(toValue: T) => toValue,
  };
});

jest.mock("expo-router/react-navigation", () => ({
  usePreventRemove: jest.fn(),
}));

jest.mock("@/features/accounts", () => ({
  useAccountBalances: jest.fn(() => ({ data: [], isFetched: true })),
}));

jest.mock("@/features/categories", () => ({
  useCategoryTree: jest.fn(() => ({ data: [], isFetched: true })),
}));

jest.mock("@/features/projects", () => ({
  useProjects: () => ({ data: [], isFetched: true }),
}));

jest.mock("@/features/currency", () => ({
  useRates: () => ({ data: { rates: {} }, isFetched: true }),
  resolveExchangeRate: () => 1_000_000,
}));

jest.mock("@/features/rules", () => ({
  keywordFromNote: (note: string) => note.trim().slice(0, 20),
  recordCategoryOutcome: jest.fn(async () => undefined),
  rulesText: {
    createFromTx: "记住这个分类规则",
    createFromTxDesc: (k: string, c: string) => `${k}->${c}`,
    ruleHint: (name: string) => name,
  },
  touchRuleMatch: jest.fn(async () => undefined),
  useRuleSuggestion: jest.fn(() => null),
  useUpsertRule: () => ({ mutate: jest.fn(), isPending: false }),
}));

jest.mock("@/features/rules/stats", () => ({
  recordSuggestionCorrection: jest.fn(async () => undefined),
}));

jest.mock("@/features/suggestions", () => ({
  orderByScore: <T,>(items: readonly T[]) => items,
  pickAutoSelect: (
    tree: Array<{ id: string; children: Array<{ id: string }> }>,
    scores: ReadonlyMap<string, number>,
  ) => {
    const candidates: Array<{
      categoryId: string;
      expandParentId: string | null;
      score: number;
    }> = [];
    for (const parent of tree) {
      const parentScore = scores.get(parent.id);
      if (parentScore !== undefined) {
        candidates.push({
          categoryId: parent.id,
          expandParentId: parent.children.length > 0 ? parent.id : null,
          score: parentScore,
        });
      }
      for (const child of parent.children) {
        const score = scores.get(child.id);
        if (score !== undefined) {
          candidates.push({ categoryId: child.id, expandParentId: parent.id, score });
        }
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (!best || best.score < 0.35) return null;
    return { categoryId: best.categoryId, expandParentId: best.expandParentId };
  },
  transferDestinationScores: () => new Map(),
  transferSourceScores: () => new Map(),
  useTransactionSuggestion: jest.fn(() => null),
}));

jest.mock("@/components/dialog", () => ({
  showDialog: jest.fn(),
  showToast: jest.fn(),
}));

jest.mock("@/lib/quickKeypad", () => ({
  isQuickKeypadAvailable: () => false,
  openKeypad: jest.fn(),
}));

jest.mock("../components/CategoryPickerModal", () => ({
  CategoryPickerModal: () => null,
}));

const mockAccounts = [
  { id: "bank", name: "银行卡", icon: "landmark", currency: "CNY" },
  { id: "cash", name: "现金", icon: "banknote", currency: "CNY" },
  { id: "card", name: "信用卡", icon: "credit-card", currency: "CNY" },
];

const mockCategories = {
  expense: [
    { id: "food", name: "餐饮", icon: "utensils", color: "#EF4444", children: [] },
    { id: "other-expense", name: "其他支出", icon: "wallet", color: "#000000", children: [] },
    { id: "rule-expense", name: "规则分类", icon: "wallet", color: "#000000", children: [] },
  ],
  income: [
    { id: "salary", name: "工资", icon: "wallet", color: "#000000", children: [] },
    { id: "other-income", name: "其他收入", icon: "wallet", color: "#000000", children: [] },
    { id: "rule-income", name: "规则分类", icon: "wallet", color: "#000000", children: [] },
  ],
  transfer: [
    { id: "transfer-fee", name: "还款", icon: "wallet", color: "#000000", children: [] },
    { id: "other-transfer", name: "其他转账", icon: "wallet", color: "#000000", children: [] },
    { id: "rule-transfer", name: "规则分类", icon: "wallet", color: "#000000", children: [] },
  ],
};

type Suggestion = {
  type: "expense" | "income" | "transfer";
  categoryId: string | null;
  accountId: string | null;
  toAccountId: string | null;
  typeSource: "statistics" | "recent" | "none";
  categorySource: "statistics" | "recent" | "none";
  accountSource: "statistics" | "recent" | "none";
  toAccountSource: "statistics" | "recent" | "none";
  categoryScores: Map<string, number>;
  accountScores: Map<string, number>;
  transferPairs: Array<{ accountId: string; toAccountId: string; score: number }>;
};

function makeSuggestion(overrides: Partial<Suggestion> = {}): Suggestion {
  return {
    type: "expense",
    categoryId: null,
    accountId: null,
    toAccountId: null,
    typeSource: "statistics",
    categorySource: "statistics",
    accountSource: "statistics",
    toAccountSource: "none",
    categoryScores: new Map(),
    accountScores: new Map(),
    transferPairs: [],
    ...overrides,
  };
}

const mockSuggestion = useTransactionSuggestion as jest.Mock;
const mockRuleSuggestion = useRuleSuggestion as jest.Mock;

const flush = async () => {
  await act(async () => {});
};

function setupQueries() {
  jest.mocked(useAccountBalances).mockReturnValue({
    data: mockAccounts,
    isFetched: true,
  } as unknown as ReturnType<typeof useAccountBalances>);
  jest.mocked(useCategoryTree).mockImplementation((categoryType) => ({
    data: mockCategories[categoryType],
    isFetched: true,
  }) as unknown as ReturnType<typeof useCategoryTree>);
}

describe("TransactionForm type/category/account prediction", () => {
  beforeEach(() => {
    mockSuggestion.mockReset();
    mockSuggestion.mockReturnValue(null);
    mockRuleSuggestion.mockReset();
    mockRuleSuggestion.mockReturnValue(null);
    (recordSuggestionCorrection as jest.Mock).mockClear();
    jest.mocked(showDialog).mockReset();
    setupQueries();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("predicts type and links category and account when amount is confirmed", async () => {
    const suggestion = makeSuggestion({
      type: "income",
      categoryId: "salary",
      accountId: "bank",
      typeSource: "statistics",
      categoryScores: new Map([["salary", 1]]),
      accountScores: new Map([["bank", 1]]),
    });
    mockSuggestion.mockReturnValue(suggestion);
    const submit = jest.fn().mockResolvedValue(undefined);
    const ref = createRef<TransactionFormHandle>();

    render(
      <TransactionForm
        ref={ref}
        mode="create"
        prefillPolicy="suggest"
        initialValues={{ amount: 5000 }}
        onSubmit={submit}
      />,
    );
    await flush();

    expect(screen.getByRole("tab", { name: "收入" }).props.accessibilityState).toEqual({
      selected: true,
    });
    expect(screen.getByRole("radio", { name: "工资" }).props.accessibilityState).toEqual({
      checked: true,
    });
    expect(
      screen.getByTestId("source-account-chip-bank").props.accessibilityState,
    ).toEqual({ checked: true });

    // 未手选时 fixed 字段应保持 undefined（可预测），而不是 null（显式固定为空）
    const calls = mockSuggestion.mock.calls.map(([options]) => options);
    const lastCall = calls[calls.length - 1];
    expect(lastCall.type).toBeNull();
    expect(lastCall.amountBaseCents).toBe(5000);
    expect(lastCall.currency).toBe("CNY");
    expect(lastCall.enabled).toBe(true);
    expect(lastCall.fixed).toEqual({
      categoryId: undefined,
      accountId: undefined,
      toAccountId: undefined,
    });

    // 类型未定时不能用默认支出的分类树过滤（否则收入身份组被过滤掉）
    expect(calls[0].allowedCategoryIds).toBeUndefined();
    expect(calls[0].allowedAccountIds).toEqual(new Set(["bank", "cash", "card"]));
    // 类型稳定后才把当前（收入）分类树作为 allowed 传入
    expect(calls[calls.length - 1].allowedCategoryIds).toEqual(
      new Set(["salary", "other-income", "rule-income"]),
    );
    expect(calls[calls.length - 1].allowedAccountIds).toEqual(
      new Set(["bank", "cash", "card"]),
    );

    await act(async () => {
      expect(await ref.current!.save()).toBe(true);
    });
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "income",
        categoryId: "salary",
        accountId: "bank",
      }),
    );
  });

  it("keeps a locked type and stops predicting after a manual type switch", async () => {
    mockSuggestion.mockReturnValue(
      makeSuggestion({
        type: "income",
        categoryId: "salary",
        accountId: "bank",
        categoryScores: new Map([["salary", 1]]),
        accountScores: new Map([["bank", 1]]),
      }),
    );

    render(
      <TransactionForm
        mode="create"
        prefillPolicy="suggest"
        initialValues={{ type: "expense", amount: 5000, typeLocked: true }}
        onSubmit={jest.fn()}
      />,
    );
    await flush();

    expect(screen.getByRole("tab", { name: "支出" }).props.accessibilityState).toEqual({
      selected: true,
    });
    expect(screen.getByRole("tab", { name: "收入" }).props.accessibilityState).toEqual({
      selected: false,
    });

    // 用户手动切换类型后 typeTouched=true，即使预测仍是收入也不再自动改类型
    fireEvent.press(screen.getByRole("tab", { name: "转账" }));
    await flush();

    expect(screen.getByRole("tab", { name: "转账" }).props.accessibilityState).toEqual({
      selected: true,
    });
    expect(screen.getByRole("tab", { name: "收入" }).props.accessibilityState).toEqual({
      selected: false,
    });
  });

  it("does not override manual type/category/account picks when prediction arrives later", async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    const ref = createRef<TransactionFormHandle>();
    const initialValues = { amount: 5000 };

    const { rerender } = render(
      <TransactionForm
        ref={ref}
        mode="create"
        prefillPolicy="suggest"
        initialValues={initialValues}
        onSubmit={submit}
      />,
    );
    await flush();

    // 预测尚未到达时手动选类型、分类、账户
    fireEvent.press(screen.getByRole("tab", { name: "收入" }));
    await flush();
    fireEvent.press(screen.getByRole("radio", { name: "工资" }));
    fireEvent.press(screen.getByTestId("source-account-chip-cash"));
    await flush();

    mockSuggestion.mockReturnValue(
      makeSuggestion({
        type: "transfer",
        categoryId: "transfer-fee",
        accountId: "card",
        toAccountId: "bank",
        categoryScores: new Map([["transfer-fee", 1]]),
        accountScores: new Map([["card", 1]]),
        transferPairs: [{ accountId: "card", toAccountId: "bank", score: 1 }],
      }),
    );
    rerender(
      <TransactionForm
        ref={ref}
        mode="create"
        prefillPolicy="suggest"
        initialValues={initialValues}
        onSubmit={submit}
      />,
    );
    await flush();

    expect(screen.getByRole("tab", { name: "收入" }).props.accessibilityState).toEqual({
      selected: true,
    });
    expect(screen.getByRole("radio", { name: "工资" }).props.accessibilityState).toEqual({
      checked: true,
    });
    expect(
      screen.getByTestId("source-account-chip-cash").props.accessibilityState,
    ).toEqual({ checked: true });

    const lastCall = mockSuggestion.mock.calls[mockSuggestion.mock.calls.length - 1][0];
    expect(lastCall.fixed.categoryId).toBe("salary");
    expect(lastCall.fixed.accountId).toBe("cash");

    await act(async () => {
      expect(await ref.current!.save()).toBe(true);
    });
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "income",
        categoryId: "salary",
        accountId: "cash",
      }),
    );
  });

  it("keeps manual category/account picks when a different type prediction arrives later", async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    const ref = createRef<TransactionFormHandle>();
    const initialValues = { amount: 5000 };

    const { rerender } = render(
      <TransactionForm
        ref={ref}
        mode="create"
        prefillPolicy="suggest"
        initialValues={initialValues}
        onSubmit={submit}
      />,
    );
    await flush();

    // 预测尚未到达时只手动选分类/账户（不选类型）
    fireEvent.press(screen.getByRole("radio", { name: "餐饮" }));
    fireEvent.press(screen.getByTestId("source-account-chip-cash"));
    await flush();

    // 随后到达一个不同类型的预测（收入）
    mockSuggestion.mockReturnValue(
      makeSuggestion({
        type: "income",
        categoryId: "salary",
        accountId: "bank",
        categoryScores: new Map([["salary", 1]]),
        accountScores: new Map([["bank", 1]]),
      }),
    );
    rerender(
      <TransactionForm
        ref={ref}
        mode="create"
        prefillPolicy="suggest"
        initialValues={initialValues}
        onSubmit={submit}
      />,
    );
    await flush();

    // 类型与手选分类/账户均保持，不被自动类型预测清空或覆盖
    expect(screen.getByRole("tab", { name: "支出" }).props.accessibilityState).toEqual({
      selected: true,
    });
    expect(screen.getByRole("tab", { name: "收入" }).props.accessibilityState).toEqual({
      selected: false,
    });
    expect(screen.getByRole("radio", { name: "餐饮" }).props.accessibilityState).toEqual({
      checked: true,
    });
    expect(
      screen.getByTestId("source-account-chip-cash").props.accessibilityState,
    ).toEqual({ checked: true });

    await act(async () => {
      expect(await ref.current!.save()).toBe(true);
    });
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "expense",
        categoryId: "food",
        accountId: "cash",
      }),
    );
  });

  it("applies a predicted transfer with source, destination and category", async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    const ref = createRef<TransactionFormHandle>();
    mockSuggestion.mockReturnValue(
      makeSuggestion({
        type: "transfer",
        categoryId: "transfer-fee",
        accountId: "bank",
        toAccountId: "cash",
        typeSource: "statistics",
        categoryScores: new Map([["transfer-fee", 1]]),
        accountScores: new Map([["bank", 1]]),
        transferPairs: [{ accountId: "bank", toAccountId: "cash", score: 1 }],
      }),
    );

    render(
      <TransactionForm
        ref={ref}
        mode="create"
        prefillPolicy="suggest"
        initialValues={{ amount: 5000 }}
        onSubmit={submit}
      />,
    );
    await flush();

    expect(screen.getByRole("tab", { name: "转账" }).props.accessibilityState).toEqual({
      selected: true,
    });
    expect(screen.getByRole("radio", { name: "还款" }).props.accessibilityState).toEqual({
      checked: true,
    });
    expect(
      screen.getByTestId("source-account-chip-bank").props.accessibilityState,
    ).toEqual({ checked: true });
    expect(
      screen.getByTestId("destination-account-chip-cash").props.accessibilityState,
    ).toEqual({ checked: true });

    await act(async () => {
      expect(await ref.current!.save()).toBe(true);
    });
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "transfer",
        categoryId: "transfer-fee",
        accountId: "bank",
        toAccountId: "cash",
      }),
    );
  });

  it("still predicts the source account after a manual destination account pick", async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    const ref = createRef<TransactionFormHandle>();
    const initialValues = { type: "transfer" as const, amount: 5000, typeLocked: true };

    const { rerender } = render(
      <TransactionForm
        ref={ref}
        mode="create"
        prefillPolicy="suggest"
        initialValues={initialValues}
        onSubmit={submit}
      />,
    );
    await flush();

    // 用户先手选转入账户（默认兜底转出为 bank，卡片可选 cash/card）；转出不得固定为 null
    fireEvent.press(screen.getByTestId("destination-account-chip-card"));
    await flush();

    const before = mockSuggestion.mock.calls[mockSuggestion.mock.calls.length - 1][0];
    expect(before.fixed).toEqual({
      categoryId: undefined,
      accountId: undefined,
      toAccountId: "card",
    });

    mockSuggestion.mockReturnValue(
      makeSuggestion({
        type: "transfer",
        categoryId: "transfer-fee",
        accountId: "cash",
        toAccountId: "card",
        categoryScores: new Map([["transfer-fee", 1]]),
        accountScores: new Map([["cash", 1]]),
        transferPairs: [{ accountId: "cash", toAccountId: "card", score: 1 }],
      }),
    );
    rerender(
      <TransactionForm
        ref={ref}
        mode="create"
        prefillPolicy="suggest"
        initialValues={initialValues}
        onSubmit={submit}
      />,
    );
    await flush();

    expect(
      screen.getByTestId("source-account-chip-cash").props.accessibilityState,
    ).toEqual({ checked: true });
    expect(
      screen.getByTestId("destination-account-chip-card").props.accessibilityState,
    ).toEqual({ checked: true });
    expect(screen.getByRole("radio", { name: "还款" }).props.accessibilityState).toEqual({
      checked: true,
    });

    await act(async () => {
      expect(await ref.current!.save()).toBe(true);
    });
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "transfer",
        categoryId: "transfer-fee",
        accountId: "cash",
        toAccountId: "card",
      }),
    );
  });

  it("still predicts the destination account after a manual source account pick", async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    const ref = createRef<TransactionFormHandle>();
    const initialValues = { type: "transfer" as const, amount: 5000, typeLocked: true };

    const { rerender } = render(
      <TransactionForm
        ref={ref}
        mode="create"
        prefillPolicy="suggest"
        initialValues={initialValues}
        onSubmit={submit}
      />,
    );
    await flush();

    // 用户手选转出账户
    fireEvent.press(screen.getByTestId("source-account-chip-cash"));
    await flush();

    // 转入账户未手选（toAccountId 为 null）时不得固定为 null，保持可预测
    const before = mockSuggestion.mock.calls[mockSuggestion.mock.calls.length - 1][0];
    expect(before.fixed).toEqual({
      categoryId: undefined,
      accountId: "cash",
      toAccountId: undefined,
    });

    mockSuggestion.mockReturnValue(
      makeSuggestion({
        type: "transfer",
        categoryId: "transfer-fee",
        accountId: "cash",
        toAccountId: "bank",
        categoryScores: new Map([["transfer-fee", 1]]),
        accountScores: new Map([["cash", 1]]),
        transferPairs: [{ accountId: "cash", toAccountId: "bank", score: 1 }],
      }),
    );
    rerender(
      <TransactionForm
        ref={ref}
        mode="create"
        prefillPolicy="suggest"
        initialValues={initialValues}
        onSubmit={submit}
      />,
    );
    await flush();

    expect(
      screen.getByTestId("source-account-chip-cash").props.accessibilityState,
    ).toEqual({ checked: true });
    expect(
      screen.getByTestId("destination-account-chip-bank").props.accessibilityState,
    ).toEqual({ checked: true });
    expect(screen.getByRole("radio", { name: "还款" }).props.accessibilityState).toEqual({
      checked: true,
    });

    await act(async () => {
      expect(await ref.current!.save()).toBe(true);
    });
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "transfer",
        categoryId: "transfer-fee",
        accountId: "cash",
        toAccountId: "bank",
      }),
    );
  });

  it("ignores recommended ids that are not in the allowed accounts/categories", async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    const ref = createRef<TransactionFormHandle>();
    mockSuggestion.mockReturnValue(
      makeSuggestion({
        type: "expense",
        categoryId: "archived-category",
        accountId: "archived-account",
        categoryScores: new Map([["archived-category", 1]]),
        accountScores: new Map([["archived-account", 1]]),
      }),
    );
    jest.mocked(showDialog).mockImplementation(() => {});

    render(
      <TransactionForm
        ref={ref}
        mode="create"
        prefillPolicy="suggest"
        initialValues={{ type: "expense", amount: 5000, typeLocked: true }}
        onSubmit={submit}
      />,
    );
    await flush();

    // 失效分类不命中，保留「其他」兜底
    expect(screen.getByRole("radio", { name: "其他支出" }).props.accessibilityState).toEqual({
      checked: true,
    });
    // 失效账户不被选中，也不会回退到 accounts[0] 抢先选中
    expect(
      screen.getByTestId("source-account-chip-bank").props.accessibilityState,
    ).toEqual({ checked: false });
    expect(
      screen.getByTestId("source-account-chip-cash").props.accessibilityState,
    ).toEqual({ checked: false });

    await act(async () => {
      expect(await ref.current!.save()).toBe(false);
    });
    expect(submit).not.toHaveBeenCalled();
    expect(showDialog).toHaveBeenCalledWith(zh.txList.needAccount);
  });

  it("falls back to expense, the 其他 category and the first account when there is no history", async () => {
    mockSuggestion.mockReturnValue(
      makeSuggestion({
        type: "expense",
        typeSource: "none",
        categoryId: null,
        accountId: null,
      }),
    );

    render(
      <TransactionForm
        mode="create"
        prefillPolicy="suggest"
        initialValues={{ amount: 5000 }}
        onSubmit={jest.fn()}
      />,
    );
    await flush();

    expect(screen.getByRole("tab", { name: "支出" }).props.accessibilityState).toEqual({
      selected: true,
    });
    expect(screen.getByRole("radio", { name: "其他支出" }).props.accessibilityState).toEqual({
      checked: true,
    });
    expect(
      screen.getByTestId("source-account-chip-bank").props.accessibilityState,
    ).toEqual({ checked: true });
  });

  it("lets a matching rule category win over the statistics recommendation", async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    const ref = createRef<TransactionFormHandle>();
    mockSuggestion.mockReturnValue(
      makeSuggestion({
        type: "expense",
        categoryId: "food",
        categoryScores: new Map([["food", 1]]),
      }),
    );
    mockRuleSuggestion.mockReturnValue({
      id: "rule-1",
      name: "餐饮规则",
      keyword: "饭",
      categoryId: "rule-expense",
    });

    render(
      <TransactionForm
        ref={ref}
        mode="create"
        prefillPolicy="suggest"
        initialValues={{ amount: 5000 }}
        onSubmit={submit}
      />,
    );
    await flush();

    expect(screen.getByRole("radio", { name: "规则分类" }).props.accessibilityState).toEqual({
      checked: true,
    });
    expect(screen.getByRole("radio", { name: "餐饮" }).props.accessibilityState).toEqual({
      checked: false,
    });
    expect(mockRuleSuggestion).toHaveBeenCalledWith(
      expect.objectContaining({ type: "expense", enabled: true }),
    );

    await act(async () => {
      expect(await ref.current!.save()).toBe(true);
    });
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({ categoryId: "rule-expense", categorySource: "rule" }),
    );
  });

  it("waits until the predicted type settles before enabling rule matching", async () => {
    mockSuggestion.mockReturnValue(
      makeSuggestion({
        type: "income",
        categoryId: "salary",
        categoryScores: new Map([["salary", 1]]),
      }),
    );
    mockRuleSuggestion.mockReturnValue({
      id: "rule-2",
      name: "收入规则",
      keyword: "工资",
      categoryId: "rule-income",
    });

    render(
      <TransactionForm
        mode="create"
        prefillPolicy="suggest"
        initialValues={{ amount: 5000 }}
        onSubmit={jest.fn()}
      />,
    );
    await flush();

    const enabledCalls = mockRuleSuggestion.mock.calls.map(
      (call) => (call[0] as { enabled?: boolean; type?: string }).enabled,
    );
    // 首帧类型预测与当前类型不一致 → 规则关闭；类型切换稳定后才开启
    expect(enabledCalls[0]).toBe(false);
    expect(enabledCalls[enabledCalls.length - 1]).toBe(true);
    expect(screen.getByRole("tab", { name: "收入" }).props.accessibilityState).toEqual({
      selected: true,
    });
    expect(screen.getByRole("radio", { name: "规则分类" }).props.accessibilityState).toEqual({
      checked: true,
    });
  });

  it("still recommends a category after switching type in edit mode without touching accounts", async () => {
    mockSuggestion.mockImplementation((options: { type?: string | null }) =>
      options.type === "income"
        ? makeSuggestion({
            type: "income",
            categoryId: "salary",
            accountId: "cash",
            categoryScores: new Map([["salary", 1]]),
            accountScores: new Map([["cash", 1]]),
          })
        : null,
    );

    render(
      <TransactionForm
        mode="edit"
        prefillPolicy="suggest"
        initialValues={{
          type: "expense",
          amount: 5000,
          fee: 0,
          accountId: "bank",
          toAccountId: null,
          categoryId: "food",
          projectId: null,
          note: "",
        }}
        onSubmit={jest.fn()}
      />,
    );
    await flush();

    fireEvent.press(screen.getByRole("tab", { name: "收入" }));
    await flush();

    expect(screen.getByRole("tab", { name: "收入" }).props.accessibilityState).toEqual({
      selected: true,
    });
    expect(screen.getByRole("radio", { name: "工资" }).props.accessibilityState).toEqual({
      checked: true,
    });
    // 编辑态分类推荐仍启用，但账户保留原值、不被推荐覆盖
    expect(
      screen.getByTestId("source-account-chip-bank").props.accessibilityState,
    ).toEqual({ checked: true });
    expect(
      screen.getByTestId("source-account-chip-cash").props.accessibilityState,
    ).toEqual({ checked: false });
    expect(mockSuggestion).toHaveBeenCalledWith(
      expect.objectContaining({ type: "income", enabled: true }),
    );
  });

  it("records an accepted suggestion correction when saving with the predicted category", async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    const ref = createRef<TransactionFormHandle>();
    mockSuggestion.mockReturnValue(
      makeSuggestion({
        type: "expense",
        categoryId: "food",
        accountId: "bank",
        categoryScores: new Map([["food", 1]]),
        accountScores: new Map([["bank", 1]]),
      }),
    );

    render(
      <TransactionForm
        ref={ref}
        mode="create"
        prefillPolicy="suggest"
        initialValues={{ amount: 5000, note: "瑞幸咖啡" }}
        onSubmit={submit}
      />,
    );
    await flush();

    expect(screen.getByRole("radio", { name: "餐饮" }).props.accessibilityState).toEqual({
      checked: true,
    });

    await act(async () => {
      expect(await ref.current!.save()).toBe(true);
    });

    expect(recordSuggestionCorrection).toHaveBeenCalledWith({
      noteKey: "瑞幸咖啡",
      amountBucket: "30-100",
      currency: "CNY",
      hour: expect.any(Number),
      predictedCategoryId: "food",
      chosenCategoryId: "food",
      origin: "suggestion",
      accepted: true,
      at: expect.any(Number),
    });
  });

  it("records a rejected suggestion correction when the user picks another category", async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    const ref = createRef<TransactionFormHandle>();
    mockSuggestion.mockReturnValue(
      makeSuggestion({
        type: "expense",
        categoryId: "food",
        accountId: "bank",
        categoryScores: new Map([["food", 1]]),
        accountScores: new Map([["bank", 1]]),
      }),
    );

    render(
      <TransactionForm
        ref={ref}
        mode="create"
        prefillPolicy="suggest"
        initialValues={{ amount: 5000, note: "瑞幸咖啡" }}
        onSubmit={submit}
      />,
    );
    await flush();

    fireEvent.press(screen.getByRole("radio", { name: "其他支出" }));
    await flush();

    await act(async () => {
      expect(await ref.current!.save()).toBe(true);
    });

    expect(recordSuggestionCorrection).toHaveBeenCalledWith({
      noteKey: "瑞幸咖啡",
      amountBucket: "30-100",
      currency: "CNY",
      hour: expect.any(Number),
      predictedCategoryId: "food",
      chosenCategoryId: "other-expense",
      origin: "suggestion",
      accepted: false,
      at: expect.any(Number),
    });
  });
});
