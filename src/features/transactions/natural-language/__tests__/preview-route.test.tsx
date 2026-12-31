import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { showDialog, showToast } from "@/components/dialog";
import { getRatesSync } from "@/features/currency";
import {
  listRules,
  recordCategoryOutcomes,
  touchRuleMatch,
} from "@/features/rules";
import { ensureBaseline } from "@/features/suggestions";
import { buildBaseline } from "@/features/suggestions/model";
import { zh } from "@/i18n/zh";
import { evalMoneyExpr } from "@/lib/calc";
import { combineDateAndTime } from "@/lib/date";
import copy from "../labels.json";
import NaturalLanguageTransactionScreen from "../../../../../app/natural-language-transaction";
import { ParseError } from "../deepseek";
import { loadNaturalLanguageContext } from "../load-context";
import { parseTransactionText } from "../remote-parser";
import type { ReviewItem } from "../review-items";
import { recordNLRecognitionSample } from "../sample-log";

const mockSheet = jest.fn();
const mockReview = jest.fn();
const mockMutateAsync = jest.fn();
const mockRouterBack = jest.fn();
const mockRouterReplace = jest.fn();
let mockSource: string | undefined;
let mockIdSeq = 0;
let mockCloseTopLayerResult = false;
let mockPending = false;

// newId depends on expo-crypto (unavailable under Jest); a counter keeps each
// parse's idempotency key unique and assertable.
jest.mock("@/lib/id", () => ({
  newId: () => `gen-id-${++mockIdSeq}`,
}));

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ source: mockSource }),
  useRouter: () => ({
    back: mockRouterBack,
    replace: mockRouterReplace,
    canGoBack: () => true,
  }),
}));
jest.mock("@/components/Icon", () => ({ Icon: () => null }));
jest.mock("@/theme", () => ({
  motion: {
    fast: 80,
    press: 45,
    spring: { snappy: { damping: 18, stiffness: 320, mass: 0.8 } },
    curve: { out: [0.23, 1, 0.32, 1] },
  },
  useTheme: () => ({
    colors: {
      primary: "#F59E0B",
      onPrimary: "#1C1917",
      text: "#FAFAF9",
      textSecondary: "#A8A29E",
      card: "#1C1917",
      border: "#292524",
      background: "#0C0A09",
      warning: "#EAB308",
      expense: "#EF4444",
    },
  }),
}));
jest.mock("@/components/navigation/secondary-sheet-screen", () => ({
  SecondarySheetScreen: (props: { children: React.ReactNode }) => {
    mockSheet(props);
    return props.children;
  },
  SheetHeaderIconButton: () => null,
}));
jest.mock("../review-screen", () => {
  const ReactActual = require("react");
  const { Text } = require("react-native");
  return {
    ReviewScreen: ReactActual.forwardRef(function Stub(
      props: Record<string, any>,
      ref: any,
    ) {
      mockReview(props);
      ReactActual.useImperativeHandle(ref, () => ({
        closeTopLayer: () => mockCloseTopLayerResult,
      }));
      return ReactActual.createElement(
        Text,
        { testID: "mock-review" },
        `items:${props.initialItems.length}`,
      );
    }),
  };
});
jest.mock("@/features/transactions/hooks", () => ({
  useCreateTransactions: () => ({
    isPending: mockPending,
    mutateAsync: mockMutateAsync,
  }),
}));
jest.mock("../load-context", () => ({ loadNaturalLanguageContext: jest.fn() }));
jest.mock("../remote-parser", () => ({ parseTransactionText: jest.fn() }));
jest.mock("@/features/suggestions", () => ({ ensureBaseline: jest.fn() }));
jest.mock("@/features/rules", () => ({
  listRules: jest.fn(),
  recordCategoryOutcomes: jest.fn(async () => undefined),
  touchRuleMatch: jest.fn(async () => undefined),
}));
jest.mock("@/features/currency", () => ({
  getRatesSync: jest.fn(() => ({
    fetchedAt: null,
    rates: { CNY: 1, USD: 7.2 },
  })),
}));
jest.mock("@/components/dialog", () => ({
  showDialog: jest.fn(),
  showToast: jest.fn(),
}));
jest.mock("@/db/client", () => ({
  db: { insert: jest.fn() },
}));
jest.mock("../sample-log", () => {
  const actual = jest.requireActual("../sample-log");
  return {
    ...actual,
    recordNLRecognitionSample: jest.fn(async () => undefined),
  };
});

const RATES = { CNY: 1, USD: 7.2 };

const snapshot = {
  context: {
    now: "2026-12-30T00:00:00.000Z",
    accounts: [
      { id: "acc-cash", name: "现金", type: "cash", currency: "CNY" },
      { id: "acc-bank", name: "银行卡", type: "bank", currency: "CNY" },
    ],
    categories: [
      { id: "cat-food", name: "餐饮", type: "expense", parentId: null },
      { id: "cat-salary", name: "工资", type: "income", parentId: null },
    ],
  },
  accountCurrencies: new Map<string, string>([
    ["acc-cash", "CNY"],
    ["acc-bank", "CNY"],
  ]),
};

const preview = (overrides: Record<string, unknown> = {}) => ({
  status: "preview" as const,
  amountCents: 2800,
  amountEvidence: null,
  currency: "CNY",
  type: "expense" as const,
  categoryId: "cat-food",
  accountId: "acc-cash",
  toAccountId: null,
  dateMs: Date.parse("2026-12-30T12:00:00+08:00"),
  note: "午饭",
  issues: [] as string[],
  violations: [] as string[],
  accountEvidence: {
    confirmationFields: [] as string[],
    inferredFields: [] as string[],
  },
  dateConfirmation: false,
  ...overrides,
});

const parsed = (items = [preview()]) => ({
  items: items.map((value) => ({ decision: {}, quote: null, preview: value })),
  modelCalled: true,
  inputGuard: null,
  elapsedMs: 1,
});

function type(text: string) {
  fireEvent.changeText(screen.getByLabelText(copy.title), text);
}

async function submit() {
  await act(async () => {
    fireEvent.press(screen.getByLabelText(copy.submit));
  });
}

function lastReviewProps() {
  return mockReview.mock.calls.at(-1)?.[0] as Record<string, any>;
}

function lastSheetProps() {
  return mockSheet.mock.calls.at(-1)?.[0] as Record<string, any>;
}

function savePayload(initialItems: ReviewItem[]) {
  const inputs = initialItems.map((item) => {
    const draft = item.draft;
    return {
      type: draft.type,
      amount: evalMoneyExpr(draft.amountText)!,
      fee: 0,
      accountId: draft.accountId!,
      toAccountId: draft.toAccountId,
      categoryId: draft.categoryId!,
      projectId: draft.projectId,
      date: combineDateAndTime(draft.dateText, draft.timeText),
      note: draft.note.trim(),
      tags: draft.tags,
      currency: draft.currency,
      categorySource: draft.categorySource ?? "manual",
    };
  });
  const templateOutcomes = [
    {
      suggestionOffered: true,
      suggestionAccepted: false,
      nlOffered: true,
      nlAccepted: true,
      ruleId: null,
    },
    {
      suggestionOffered: true,
      suggestionAccepted: true,
      nlOffered: false,
      nlAccepted: false,
      ruleId: "rule-1",
    },
  ];
  return {
    inputs,
    outcomes: initialItems.map((_, index) => templateOutcomes[index % 2]!),
    keys: initialItems.map((item) => item.key),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSource = undefined;
  mockCloseTopLayerResult = false;
  mockPending = false;
  mockIdSeq = 0;
  jest.mocked(loadNaturalLanguageContext).mockResolvedValue(snapshot as never);
  jest.mocked(ensureBaseline).mockResolvedValue(buildBaseline([]));
  jest.mocked(listRules).mockResolvedValue([]);
  jest.mocked(getRatesSync).mockReturnValue({ fetchedAt: null, rates: RATES });
});

it("parses once and opens the review screen with built items and names", async () => {
  jest.mocked(parseTransactionText).mockResolvedValue(
    parsed([
      preview({ note: "午饭", amountCents: 2800 }),
      preview({
        note: "打车",
        amountCents: 1500,
        categoryId: null,
        accountId: null,
      }),
    ]) as never,
  );
  render(<NaturalLanguageTransactionScreen />);
  type("午饭 28，打车 15");
  await submit();

  expect(parseTransactionText).toHaveBeenCalledTimes(1);
  expect(parseTransactionText).toHaveBeenCalledWith(
    "午饭 28，打车 15",
    snapshot.context,
    expect.objectContaining({ signal: expect.anything() }),
  );
  expect(ensureBaseline).toHaveBeenCalledTimes(1);
  expect(listRules).toHaveBeenCalledTimes(1);

  const props = lastReviewProps();
  expect(props.text).toBe("午饭 28，打车 15");
  expect(props.initialItems).toHaveLength(2);
  expect(props.initialItems[0].clientTag).toBe("natural-language:gen-id-1:0");
  expect(props.initialItems[1].clientTag).toBe("natural-language:gen-id-1:1");
  expect(props.initialItems[0].draft.note).toBe("午饭");
  expect(props.initialItems[1].draft.note).toBe("打车");
  expect(props.categoryNames.get("cat-food")).toBe("餐饮");
  expect(props.accountNames.get("acc-cash")).toBe("现金");
  expect(props.rates).toEqual(RATES);
  expect(props.submitting).toBe(false);
  expect(props.onModifyText).toEqual(expect.any(Function));
  expect(props.onManual).toEqual(expect.any(Function));
  expect(props.onSave).toEqual(expect.any(Function));
  expect(getRatesSync).toHaveBeenCalled();
  expect(lastSheetProps()).toMatchObject({
    title: copy.title,
    initialScrimOpacity: 0,
  });
  expect(screen.getByTestId("mock-review").props.children).toBe("items:2");
});

it("shows a clarification when nothing usable was parsed", async () => {
  jest
    .mocked(parseTransactionText)
    .mockResolvedValue(
      parsed([preview({ type: null })]) as never,
    );
  render(<NaturalLanguageTransactionScreen />);
  type("今天天气不错");
  await submit();
  expect(screen.getByText(copy.clarifyTitle)).toBeTruthy();
  expect(screen.getByText(copy.clarify)).toBeTruthy();
  expect(mockReview).not.toHaveBeenCalled();
});

it("shows a clarification for a valid empty items array", async () => {
  jest
    .mocked(parseTransactionText)
    .mockResolvedValue(
      parsed([]) as never,
    );
  render(<NaturalLanguageTransactionScreen />);
  type("今天天气不错");
  await submit();
  expect(screen.getByText(copy.clarifyTitle)).toBeTruthy();
  expect(screen.getByText(copy.clarify)).toBeTruthy();
  expect(mockReview).not.toHaveBeenCalled();
});

it("maps a transport failure to actionable copy and retries the same text", async () => {
  jest
    .mocked(parseTransactionText)
    .mockRejectedValueOnce(new ParseError("rate_limited", "429"))
    .mockResolvedValueOnce(parsed() as never);
  render(<NaturalLanguageTransactionScreen />);
  type("午饭 28");
  await submit();
  expect(screen.getByText(copy.failures.rate_limited)).toBeTruthy();
  expect(mockReview).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.press(screen.getByLabelText(copy.retry));
  });
  expect(parseTransactionText).toHaveBeenCalledTimes(2);
  expect(mockReview).toHaveBeenCalled();
  expect(lastReviewProps().initialItems).toHaveLength(1);
});

it("maps an unexpected error to the invalid_response copy", async () => {
  jest.mocked(parseTransactionText).mockRejectedValueOnce(new Error("boom"));
  render(<NaturalLanguageTransactionScreen />);
  type("午饭 28");
  await submit();
  expect(screen.getByText(copy.failures.invalid_response)).toBeTruthy();
});

it("keeps the sentence and mints a fresh parse id when editing from review", async () => {
  jest.mocked(parseTransactionText).mockResolvedValue(parsed() as never);
  render(<NaturalLanguageTransactionScreen />);
  type("午饭 28");
  await submit();
  expect(lastReviewProps().initialItems[0].clientTag).toBe(
    "natural-language:gen-id-1:0",
  );
  await act(async () => {
    lastReviewProps().onModifyText();
  });
  expect(screen.getByLabelText(copy.title).props.value).toBe("午饭 28");
  await submit();
  expect(lastReviewProps().initialItems[0].clientTag).toBe(
    "natural-language:gen-id-2:0",
  );
});

it("keeps the sentence when the user goes back to editing from clarify", async () => {
  jest
    .mocked(parseTransactionText)
    .mockResolvedValue(parsed([preview({ type: null })]) as never);
  render(<NaturalLanguageTransactionScreen />);
  type("午餐18元，公交2元");
  await submit();
  await act(async () => {
    fireEvent.press(screen.getByLabelText(copy.editText));
  });
  expect(screen.getByLabelText(copy.title).props.value).toBe("午餐18元，公交2元");
});

it("navigates to manual entry from review", async () => {
  jest.mocked(parseTransactionText).mockResolvedValue(parsed() as never);
  render(<NaturalLanguageTransactionScreen />);
  type("午饭 28");
  await submit();
  await act(async () => {
    lastReviewProps().onManual();
  });
  expect(mockRouterReplace).toHaveBeenCalledWith("/add-transaction");
});

it("saves via batch hook, records outcomes and rule touches, toasts and exits", async () => {
  jest.mocked(parseTransactionText).mockResolvedValue(
    parsed([
      preview({ note: "午饭", amountCents: 2800 }),
      preview({ note: "打车", amountCents: 1500 }),
    ]) as never,
  );
  render(<NaturalLanguageTransactionScreen />);
  type("午饭 28");
  await submit();
  const items = lastReviewProps().initialItems as ReviewItem[];
  const payload = savePayload(items);
  await act(async () => {
    await lastReviewProps().onSave(payload);
  });
  expect(mockMutateAsync).toHaveBeenCalledWith(payload.inputs);
  expect(recordCategoryOutcomes).toHaveBeenCalledTimes(1);
  expect(recordCategoryOutcomes).toHaveBeenCalledWith([
    {
      suggestionOffered: true,
      suggestionAccepted: false,
      nlOffered: true,
      nlAccepted: true,
    },
    {
      suggestionOffered: true,
      suggestionAccepted: true,
      nlOffered: false,
      nlAccepted: false,
    },
  ]);
  expect(touchRuleMatch).toHaveBeenCalledTimes(1);
  expect(touchRuleMatch).toHaveBeenCalledWith("rule-1");
  expect(recordNLRecognitionSample).toHaveBeenCalledTimes(1);
  const sample = jest.mocked(recordNLRecognitionSample).mock.calls[0]![0];
  expect(sample.text).toBe("午饭 28");
  expect(sample.parseId).toBe("gen-id-1");
  expect(sample.initialItems).toHaveLength(2);
  expect(sample.result.entries).toEqual([
    expect.objectContaining({
      key: "gen-id-1:0",
      changedFields: [],
      accepted: true,
      categorySource: "nl",
    }),
    expect.objectContaining({
      key: "gen-id-1:1",
      changedFields: [],
      accepted: true,
      categorySource: "nl",
    }),
  ]);
  expect(sample.result.acceptedDirectly).toBe(true);
  expect(sample.result.deletedKeys).toEqual([]);
  expect(showToast).toHaveBeenCalledWith(
    `${copy.savedToastPrefix} 2 ${copy.savedToastSuffix}`,
  );
  expect(mockRouterBack).toHaveBeenCalled();
});

it("keeps the review screen and shows an error dialog when saving fails", async () => {
  jest.mocked(parseTransactionText).mockResolvedValue(parsed() as never);
  mockMutateAsync.mockRejectedValueOnce(new Error("写入失败"));
  render(<NaturalLanguageTransactionScreen />);
  type("午饭 28");
  await submit();
  const items = lastReviewProps().initialItems as ReviewItem[];
  await act(async () => {
    await lastReviewProps().onSave(savePayload(items));
  });
  expect(showDialog).toHaveBeenCalledWith(zh.common.error, "写入失败");
  expect(recordCategoryOutcomes).not.toHaveBeenCalled();
  expect(touchRuleMatch).not.toHaveBeenCalled();
  expect(recordNLRecognitionSample).not.toHaveBeenCalled();
  expect(showToast).not.toHaveBeenCalled();
  expect(mockRouterBack).not.toHaveBeenCalled();
  expect(screen.getByTestId("mock-review")).toBeTruthy();
});

it("still toasts and exits when sample logging fails", async () => {
  jest.mocked(parseTransactionText).mockResolvedValue(parsed() as never);
  jest
    .mocked(recordNLRecognitionSample)
    .mockRejectedValueOnce(new Error("日志写入失败"));
  const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
  render(<NaturalLanguageTransactionScreen />);
  type("午饭 28");
  await submit();
  const items = lastReviewProps().initialItems as ReviewItem[];
  await act(async () => {
    await lastReviewProps().onSave(savePayload(items));
  });
  expect(recordNLRecognitionSample).toHaveBeenCalledTimes(1);
  expect(warnSpy).toHaveBeenCalled();
  expect(showToast).toHaveBeenCalled();
  expect(mockRouterBack).toHaveBeenCalled();
  warnSpy.mockRestore();
});

it("passes submitting from the batch mutation", async () => {
  jest.mocked(parseTransactionText).mockResolvedValue(parsed() as never);
  mockPending = true;
  render(<NaturalLanguageTransactionScreen />);
  type("午饭 28");
  await submit();
  expect(lastReviewProps().submitting).toBe(true);
});

it("lets the review screen consume the back press before the sheet dismisses", async () => {
  jest.mocked(parseTransactionText).mockResolvedValue(parsed() as never);
  render(<NaturalLanguageTransactionScreen />);
  type("午饭 28");
  await submit();
  const sheetProps = lastSheetProps();
  mockCloseTopLayerResult = true;
  expect(sheetProps.onBeforeDismiss()).toBe(false);
  mockCloseTopLayerResult = false;
  expect(sheetProps.onBeforeDismiss()).toBe(true);
});

it("marks the launcher entry and starts the desktop scrim at the sheet value", async () => {
  mockSource = "launcher";
  jest.mocked(parseTransactionText).mockResolvedValue(parsed() as never);
  render(<NaturalLanguageTransactionScreen />);
  expect(mockSheet.mock.calls.at(-1)?.[0]).toMatchObject({
    title: copy.title,
    initialScrimOpacity: 0.38,
  });
  type("午饭 28");
  await submit();
  expect(lastSheetProps()).toMatchObject({
    title: copy.title,
    initialScrimOpacity: 0.38,
  });
});
