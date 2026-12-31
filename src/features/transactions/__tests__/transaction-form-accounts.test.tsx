import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { createRef } from "react";
import { StyleSheet } from "react-native";
import * as Reanimated from "react-native-reanimated";
import { useAccountBalances } from "@/features/accounts";
import { useCategoryTree } from "@/features/categories";
import { zh } from "@/i18n/zh";
import { DEFAULT_THEME_PREF, resolveTheme } from "@/theme";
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
  useAccountBalances: jest.fn(),
}));

jest.mock("@/features/categories", () => ({
  useCategoryTree: jest.fn(),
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
  useRuleSuggestion: () => null,
  useUpsertRule: () => ({ mutate: jest.fn(), isPending: false }),
}));

jest.mock("@/features/suggestions", () => ({
  orderByScore: <T,>(items: readonly T[]) => items,
  pickAutoSelect: () => null,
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
  { id: "a1", name: "微信钱包", icon: "wallet", currency: "CNY" },
  { id: "a2", name: "现金", icon: "banknote", currency: "CNY" },
  { id: "a3", name: "支付宝", icon: "smartphone", currency: "CNY" },
  { id: "a4", name: "招商银行信用卡", icon: "credit-card", currency: "CNY" },
  { id: "a5", name: "工商银行储蓄卡（房贷）", icon: "landmark", currency: "CNY" },
  { id: "a6", name: "建设银行储蓄卡（工资卡长名称）", icon: "landmark", currency: "CNY" },
];

const mockCategories = [
  { id: "c1", name: "餐饮", icon: "utensils", color: "#EF4444", children: [] },
];

const baseExpense = {
  type: "expense" as const,
  amount: 3600,
  fee: 0,
  accountId: "a1",
  categoryId: "c1",
  note: "",
  dateMs: new Date(2026, 11, 30, 12, 30).getTime(),
};

describe("TransactionForm inline account picker", () => {
  beforeEach(() => {
    jest.spyOn(Reanimated, "useReducedMotion").mockReturnValue(true);
    jest.mocked(useAccountBalances).mockReturnValue({
      data: mockAccounts,
      isFetched: true,
    } as unknown as ReturnType<typeof useAccountBalances>);
    jest.mocked(useCategoryTree).mockReturnValue({
      data: mockCategories,
      isFetched: true,
    } as unknown as ReturnType<typeof useCategoryTree>);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("支出模式默认露出 4 个账户且无横向滚动容器，展开搜索选中第 6 个后收起仍可见并可保存", async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    const ref = createRef<TransactionFormHandle>();
    render(
      <TransactionForm
        ref={ref}
        mode="create"
        initialValues={baseExpense}
        onSubmit={submit}
      />,
    );

    const firstChip = screen.getByTestId("source-account-chip-a1");
    let cursor = firstChip.parent;
    while (cursor) {
      expect(cursor.props.horizontal).not.toBe(true);
      cursor = cursor.parent;
    }

    expect(screen.getByTestId("source-account-chip-a4")).toBeTruthy();
    expect(screen.queryByTestId("source-account-chip-a5")).toBeNull();
    expect(screen.queryByTestId("source-account-chip-a6")).toBeNull();
    expect(screen.getByText(zh.tx.accountAll(6))).toBeTruthy();

    fireEvent.press(screen.getByTestId("source-account-all"));
    fireEvent.changeText(screen.getByTestId("source-account-search"), "工资卡");
    expect(screen.queryByTestId("source-account-chip-a1")).toBeNull();
    fireEvent.press(screen.getByTestId("source-account-chip-a6"));

    expect(screen.queryByTestId("source-account-search")).toBeNull();
    expect(screen.getByTestId("source-account-chip-a6")).toBeTruthy();

    await act(async () => {
      expect(await ref.current!.save()).toBe(true);
    });
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ accountId: "a6" }));
  });

  it("转账模式两张卡独立展开搜索、转入排除转出并区分主色与转账蓝、撞车时清空转入", async () => {
    const submit = jest.fn().mockResolvedValue(undefined);
    render(
      <TransactionForm
        mode="create"
        initialValues={{
          ...baseExpense,
          type: "transfer",
          accountId: "a1",
          toAccountId: "a2",
        }}
        onSubmit={submit}
      />,
    );

    expect(screen.getByTestId("source-account-all")).toHaveTextContent(zh.tx.accountAll(6));
    expect(screen.getByTestId("destination-account-all")).toHaveTextContent(zh.tx.accountAll(5));
    expect(screen.queryByTestId("destination-account-chip-a1")).toBeNull();

    const theme = resolveTheme(DEFAULT_THEME_PREF, "light");
    const sourceChip = StyleSheet.flatten(
      screen.getByTestId("source-account-chip-a1").props.style,
    );
    const destinationChip = StyleSheet.flatten(
      screen.getByTestId("destination-account-chip-a2").props.style,
    );
    expect(sourceChip.backgroundColor).toBe(theme.colors.selection);
    expect(sourceChip.borderColor).toBe(theme.colors.primary);
    expect(destinationChip.backgroundColor).toBe(theme.colors.selection);
    expect(destinationChip.borderColor).toBe(theme.colors.transfer);

    fireEvent.press(screen.getByTestId("source-account-all"));
    fireEvent.changeText(screen.getByTestId("source-account-search"), "现金");
    expect(screen.queryByTestId("destination-account-search")).toBeNull();
    expect(screen.getByTestId("destination-account-all")).toBeTruthy();

    fireEvent.press(screen.getByTestId("source-account-chip-a2"));
    expect(screen.getByTestId("transaction-save")).toBeDisabled();
    expect(screen.queryByTestId("destination-account-chip-a2")).toBeNull();
  });

  it("切换交易类型与变更 sessionKey 都会收起展开的账户卡片并清空搜索词", () => {
    const { rerender } = render(
      <TransactionForm
        mode="create"
        sessionKey="s1"
        initialValues={baseExpense}
        onSubmit={jest.fn()}
      />,
    );

    fireEvent.press(screen.getByTestId("source-account-all"));
    fireEvent.changeText(screen.getByTestId("source-account-search"), "招");

    fireEvent.press(screen.getByRole("tab", { name: zh.tx.income }));
    fireEvent.press(screen.getByRole("tab", { name: zh.tx.expense }));
    expect(screen.queryByTestId("source-account-search")).toBeNull();

    fireEvent.press(screen.getByTestId("source-account-all"));
    fireEvent.changeText(screen.getByTestId("source-account-search"), "建");

    rerender(
      <TransactionForm
        mode="create"
        sessionKey="s2"
        initialValues={{ ...baseExpense, amount: 5000 }}
        onSubmit={jest.fn()}
      />,
    );
    expect(screen.queryByTestId("source-account-search")).toBeNull();
    fireEvent.press(screen.getByTestId("source-account-all"));
    expect(screen.getByTestId("source-account-search").props.value).toBe("");
  });
});
