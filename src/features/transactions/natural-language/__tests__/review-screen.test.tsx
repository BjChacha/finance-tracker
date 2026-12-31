import { createRef } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react-native";
import { ScrollView, StyleSheet } from "react-native";
import { showDialog } from "@/components/dialog";
import type { DialogButton } from "@/components/dialog";
import copy from "../labels.json";
import {
  ReviewScreen,
  type ReviewScreenHandle,
  type ReviewScreenProps,
} from "../review-screen";
import type { ReviewItem } from "../review-items";
import type { TransactionFormDraft } from "../../transaction-draft";

const mockFormProps = jest.fn();
let mockOverlaysOpen = false;
let mockIconNames: string[] = [];

jest.mock("@/components/dialog", () => ({
  showDialog: jest.fn(),
  showToast: jest.fn(),
}));

jest.mock("@/components/Icon", () => ({
  Icon: ({ name }: { name: string }) => {
    mockIconNames.push(name);
    return null;
  },
}));

jest.mock("@/theme", () => ({
  motion: {
    fast: 120,
    base: 180,
    press: 45,
    spring: { snappy: { damping: 18, stiffness: 320, mass: 0.8 } },
    curve: { out: [0.23, 1, 0.32, 1] },
  },
  useTheme: () => ({
    dark: false,
    colors: {
      background: "#F5F5F4",
      card: "#FFFFFF",
      raised: "#FFFFFF",
      rail: "#00000011",
      text: "#1C1917",
      textSecondary: "#78716C",
      border: "#E7E5E4",
      primary: "#F59E0B",
      onPrimary: "#1C1917",
      expense: "#EF4444",
      income: "#10B981",
      transfer: "#3B82F6",
      warning: "#EAB308",
    },
  }),
}));

jest.mock("../../components/TransactionForm", () => {
  const ReactActual = require("react");
  const RN = require("react-native");
  const Stub = ReactActual.forwardRef(
    function Stub(props: Record<string, any>, ref: any) {
      mockFormProps(props);
      ReactActual.useImperativeHandle(ref, () => ({
        closeOverlaysIfAny: () => mockOverlaysOpen,
        prepareDismiss: async () => true,
        save: async () => true,
      }));
      return ReactActual.createElement(
        RN.View,
        { testID: "mock-tx-form" },
        ReactActual.createElement(RN.Pressable, {
          testID: "mock-update-note",
          onPress: () =>
            props.onDraftChange?.({ ...props.initialDraft, note: "新备注" }),
        }),
        ReactActual.createElement(RN.Pressable, {
          testID: "mock-apply-category",
          onPress: () =>
            props.onDraftChange?.({
              ...props.initialDraft,
              categoryId: "cat-food",
              categorySource: "manual",
            }),
        }),
        ReactActual.createElement(RN.Pressable, {
          testID: "mock-select-date",
          onPress: () =>
            props.onDraftChange?.({
              ...props.initialDraft,
              dateSelected: true,
            }),
        }),
        ReactActual.createElement(RN.Pressable, {
          testID: "mock-action",
          onPress: () => props.onAction?.(),
        }),
      );
    },
  );
  return { TransactionForm: Stub };
});

type FormProps = {
  initialDraft: TransactionFormDraft;
  prefillPolicy?: string;
  mode?: string;
  clientTag?: string | null;
  actionLabel?: string;
  actionHint?: string;
  onDraftChange?: (draft: TransactionFormDraft) => void;
  onAction?: () => void;
  dateSelectionRequiredMessage?: string;
  sessionKey?: string;
  onSubmit?: unknown;
};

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

function defaultItems(): ReviewItem[] {
  return [
    makeItem("p1:0", {
      clientTag: "natural-language:p1:0",
      draft: makeDraft({ note: "午饭", amountText: "28" }),
    }),
    makeItem("p1:1", {
      clientTag: "natural-language:p1:1",
      draft: makeDraft({
        note: "打车",
        amountText: "15",
        categoryId: null,
        dateText: "2026-12-30",
        timeText: "09:15",
      }),
      recognized: { categoryId: null, accountId: "acc-cash", toAccountId: null },
    }),
    makeItem("p1:2", {
      clientTag: "natural-language:p1:2",
      draft: makeDraft({
        type: "income",
        note: "工资",
        amountText: "5000",
        categoryId: "cat-salary",
        accountId: "acc-bank",
        dateText: "2026-12-29",
        timeText: "10:00",
      }),
      recognized: {
        categoryId: "cat-salary",
        accountId: "acc-bank",
        toAccountId: null,
      },
    }),
  ];
}

const categoryNames = new Map<string, string>([
  ["cat-food", "餐饮"],
  ["cat-salary", "工资"],
  ["repay", "还款"],
]);
const accountNames = new Map<string, string>([
  ["acc-cash", "现金"],
  ["acc-bank", "银行卡"],
]);

function lastFormProps(): FormProps {
  const calls = mockFormProps.mock.calls;
  return calls[calls.length - 1]![0] as FormProps;
}

function renderScreen(overrides: Partial<ReviewScreenProps> = {}) {
  const onModifyText = jest.fn();
  const onManual = jest.fn();
  const onSave = jest.fn();
  const props: ReviewScreenProps = {
    text: "午饭 28，打车 15，工资 5000",
    initialItems: defaultItems(),
    categoryNames,
    accountNames,
    rates: {},
    submitting: false,
    onModifyText,
    onManual,
    onSave,
    ...overrides,
  };
  const ref = createRef<ReviewScreenHandle>();
  render(<ReviewScreen ref={ref} {...props} />);
  return {
    ref,
    props,
    onModifyText: props.onModifyText as jest.Mock,
    onManual: props.onManual as jest.Mock,
    onSave: props.onSave as jest.Mock,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockOverlaysOpen = false;
  mockIconNames = [];
  jest.mocked(showDialog).mockReset();
});

describe("ReviewScreen", () => {
  it("renders three cards with title, amount, account, date, and missing-category warning", () => {
    renderScreen();

    expect(screen.getByText("午饭")).toBeTruthy();
    expect(screen.getByText("打车")).toBeTruthy();
    expect(screen.getByText("工资")).toBeTruthy();
    expect(screen.getByText("-¥28.00")).toBeTruthy();
    expect(screen.getAllByText(/现金/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2026-12-30 12:00/).length).toBeGreaterThan(0);

    expect(screen.getByTestId("review-item-icon-p1:1")).toBeTruthy();
    expect(screen.getByText(copy.missingCategory)).toBeTruthy();
    const header = screen.getByTestId("review-item-header-p1:0");
    const remove = screen.getByTestId("review-item-remove-p1:0");
    expect(header.props.accessibilityRole).toBe("button");
    expect(remove.props.accessibilityRole).toBe("button");
    expect(header.props.accessibilityLabel).toContain("午饭");
    expect(header.props.accessibilityLabel).toContain("-¥28.00");
    expect(header.props.accessibilityLabel).toContain("餐饮 · 现金");
    expect(header.props.accessibilityLabel).toContain("2026-12-30 12:00");
    expect(within(header).getByTestId("review-item-chevron-p1:0")).toBeTruthy();
    expect(within(header).queryByTestId("review-item-remove-p1:0")).toBeNull();
    expect(
      screen.getByTestId("review-item-header-p1:1").props.accessibilityLabel,
    ).toContain(copy.missingCategory);
    expect(
      screen.getByTestId("review-item-header-p1:1").props.accessibilityState,
    ).toEqual({ expanded: false });
    expect(
      screen.getByText(copy.reviewHint.replace("{count}", "3")),
    ).toBeTruthy();
    expect(screen.getByText("共 3 笔 · 支出 ¥43.00")).toBeTruthy();
    expect(screen.getByText("保存 3 笔")).toBeTruthy();
  });

  it("expands one card at a time and passes the draft props to TransactionForm", () => {
    const items = defaultItems();
    renderScreen({ initialItems: items });
    expect(mockIconNames.filter((name) => name === "chevron-up")).toHaveLength(3);
    expect(mockIconNames).not.toContain("chevron-down");

    mockIconNames = [];
    fireEvent.press(screen.getByTestId("review-item-header-p1:1"));
    expect(mockIconNames).toContain("chevron-down");
    expect(mockIconNames.filter((name) => name === "chevron-up")).toHaveLength(2);
    expect(screen.getByTestId("review-item-editor-p1:1")).toBeTruthy();
    expect(screen.queryByTestId("review-item-editor-p1:0")).toBeNull();
    expect(screen.queryByTestId("review-item-editor-p1:2")).toBeNull();
    expect(screen.getByTestId("review-item-header-p1:1").props.accessibilityState).toEqual({
      expanded: true,
    });
    const props = lastFormProps();
    expect(props.initialDraft).toBe(items[1]!.draft);
    expect(props.prefillPolicy).toBe("explicit");
    expect(props.mode).toBe("create");
    expect(props.clientTag).toBe(items[1]!.clientTag);
    expect(props.actionLabel).toBe(copy.finishEditing);

    fireEvent.press(screen.getByTestId("review-item-header-p1:0"));
    expect(screen.queryByTestId("review-item-editor-p1:1")).toBeNull();
    expect(screen.getByTestId("review-item-editor-p1:0")).toBeTruthy();
    expect(lastFormProps().initialDraft).toBe(items[0]!.draft);
  });

  it("collapses on header tap and retains draft edits across reopen", () => {
    renderScreen();

    fireEvent.press(screen.getByTestId("review-item-header-p1:0"));
    expect(screen.getByTestId("review-item-editor-p1:0")).toBeTruthy();

    fireEvent.press(screen.getByTestId("mock-update-note"));
    expect(screen.getByText("新备注")).toBeTruthy();

    fireEvent.press(screen.getByTestId("review-item-header-p1:0"));
    expect(screen.queryByTestId("review-item-editor-p1:0")).toBeNull();

    fireEvent.press(screen.getByTestId("review-item-header-p1:0"));
    expect(screen.getByTestId("review-item-editor-p1:0")).toBeTruthy();
    expect(lastFormProps().initialDraft.note).toBe("新备注");
  });

  it("collapses when the embedded form action is triggered", () => {
    const { onSave } = renderScreen();

    fireEvent.press(screen.getByTestId("review-item-header-p1:0"));
    expect(screen.getByTestId("review-item-editor-p1:0")).toBeTruthy();

    fireEvent.press(screen.getByTestId("mock-action"));
    expect(screen.queryByTestId("review-item-editor-p1:0")).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("blocks save until issues are resolved, then calls onSave with aligned payload", async () => {
    const { onSave } = renderScreen();

    expect(screen.getByText("还差 1 项待补全")).toBeTruthy();
    expect(screen.getByTestId("review-save")).toBeDisabled();

    fireEvent.press(screen.getByTestId("review-item-header-p1:1"));
    fireEvent.press(screen.getByTestId("mock-apply-category"));

    expect(screen.queryByText("还差 1 项待补全")).toBeNull();
    expect(screen.getByTestId("review-save")).toBeEnabled();

    await act(async () => {
      fireEvent.press(screen.getByTestId("review-save"));
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    const payload = onSave.mock.calls[0]![0];
    expect(payload.inputs).toHaveLength(3);
    expect(payload.outcomes).toHaveLength(3);
    expect(payload.keys).toEqual(["p1:0", "p1:1", "p1:2"]);
  });

  it("confirms removal and shows the empty state after the last item", () => {
    const { onModifyText, onManual } = renderScreen({
      initialItems: [defaultItems()[0]!],
    });

    fireEvent.press(screen.getByTestId("review-item-remove-p1:0"));
    expect(screen.queryByTestId("review-item-editor-p1:0")).toBeNull();
    expect(
      screen.getByTestId("review-item-header-p1:0").props.accessibilityState,
    ).toEqual({ expanded: false });
    expect(showDialog).toHaveBeenCalledTimes(1);
    expect(showDialog).toHaveBeenCalledWith(
      copy.removeTitle,
      copy.removeMessage,
      expect.any(Array),
    );
    const buttons = jest.mocked(showDialog).mock.calls[0]![2] as DialogButton[];
    const cancel = buttons.find((button) => button.style === "cancel");
    const confirm = buttons.find((button) => button.style === "destructive");
    expect(cancel).toBeTruthy();
    expect(confirm?.text).toBe(copy.removeConfirm);

    act(() => {
      confirm?.onPress?.();
    });
    expect(screen.queryByTestId("review-item-p1:0")).toBeNull();
    expect(screen.getByTestId("review-empty")).toBeTruthy();
    expect(screen.queryByTestId("review-save")).toBeNull();
    expect(screen.getByText(copy.emptyTitle)).toBeTruthy();
    expect(screen.getByText(copy.emptyMessage)).toBeTruthy();

    fireEvent.press(screen.getByTestId("review-empty-edit"));
    fireEvent.press(screen.getByTestId("review-empty-manual"));
    expect(onModifyText).toHaveBeenCalledTimes(1);
    expect(onManual).toHaveBeenCalledTimes(1);
  });

  it("closeTopLayer closes form overlays first, then collapses, then returns false", () => {
    const { ref } = renderScreen();

    expect(ref.current?.closeTopLayer()).toBe(false);

    fireEvent.press(screen.getByTestId("review-item-header-p1:0"));
    let consumed = false;
    act(() => {
      consumed = ref.current!.closeTopLayer();
    });
    expect(consumed).toBe(true);
    expect(screen.queryByTestId("review-item-editor-p1:0")).toBeNull();

    fireEvent.press(screen.getByTestId("review-item-header-p1:0"));
    mockOverlaysOpen = true;
    act(() => {
      consumed = ref.current!.closeTopLayer();
    });
    expect(consumed).toBe(true);
    expect(screen.getByTestId("review-item-editor-p1:0")).toBeTruthy();

    mockOverlaysOpen = false;
    act(() => {
      consumed = ref.current!.closeTopLayer();
    });
    expect(consumed).toBe(true);
    expect(screen.queryByTestId("review-item-editor-p1:0")).toBeNull();

    expect(ref.current?.closeTopLayer()).toBe(false);
  });

  it("passes datePendingHint only to items whose date needs confirmation", () => {
    const pending = makeItem("p1:0", {
      draft: makeDraft({ dateSelected: false, dateText: "2026-12-30" }),
      flags: { dateNeedsConfirmation: true, directionNeedsConfirmation: false },
    });
    renderScreen({ initialItems: [pending] });

    expect(screen.getAllByText(copy.datePending).length).toBeGreaterThan(0);
    expect(
      screen.getByTestId("review-item-header-p1:0").props.accessibilityLabel,
    ).toContain(copy.datePending);
    fireEvent.press(screen.getByTestId("review-item-header-p1:0"));
    expect(lastFormProps().dateSelectionRequiredMessage).toBe(
      copy.datePendingHint,
    );

    fireEvent.press(screen.getByTestId("mock-select-date"));
    expect(screen.queryByText(copy.datePending)).toBeNull();
    const label = screen.getByTestId("review-item-header-p1:0").props
      .accessibilityLabel;
    expect(label).not.toContain(copy.datePending);
    expect(label).toContain("2026-12-30 12:00");
  });

  it("scrolls the expanded card header into view when a card is opened", () => {
    renderScreen();
    const scrollTo = ScrollView.prototype.scrollTo as jest.Mock;
    scrollTo.mockClear();

    fireEvent.press(screen.getByTestId("review-item-header-p1:1"));
    // 展开后布局回调给出卡片新 y（上一张收起可能改变其位置）
    fireEvent(screen.getByTestId("review-item-p1:1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 320, width: 360, height: 432 } },
    });

    expect(scrollTo).toHaveBeenCalledWith({ y: 312, animated: true });
    scrollTo.mockClear();
    // 再次布局不应重复滚动
    fireEvent(screen.getByTestId("review-item-p1:1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 320, width: 360, height: 432 } },
    });
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("ignores rapid double taps on save while the first submission is pending", async () => {
    let complete!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          complete = resolve;
        }),
    );
    renderScreen({
      initialItems: [defaultItems()[0]!],
      onSave,
    });

    act(() => {
      fireEvent.press(screen.getByTestId("review-save"));
      fireEvent.press(screen.getByTestId("review-save"));
    });
    expect(onSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      complete();
    });
  });

  it("keeps the review list usable if onSave rejects", async () => {
    const onSave = jest.fn().mockRejectedValueOnce(new Error("写入失败"));
    renderScreen({
      initialItems: [defaultItems()[0]!],
      onSave,
    });

    await act(async () => {
      fireEvent.press(screen.getByTestId("review-save"));
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("review-save")).toBeEnabled();

    await act(async () => {
      fireEvent.press(screen.getByTestId("review-save"));
    });
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  it("renders transfer destination and blue amount", () => {
    const transfer = makeItem("p1:0", {
      draft: makeDraft({
        type: "transfer",
        note: "还款",
        amountText: "100",
        categoryId: "repay",
        accountId: "acc-cash",
        toAccountId: "acc-bank",
      }),
      recognized: {
        categoryId: "repay",
        accountId: "acc-cash",
        toAccountId: "acc-bank",
      },
    });
    renderScreen({ initialItems: [transfer] });

    expect(screen.getByText(/现金 → 银行卡/)).toBeTruthy();
    const amount = screen.getByText("¥100.00");
    expect(StyleSheet.flatten(amount.props.style).color).toBe("#3B82F6");
  });
});
