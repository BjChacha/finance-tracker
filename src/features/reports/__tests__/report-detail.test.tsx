import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { showDialog } from "@/components/dialog";
import { zh } from "@/i18n/zh";
import { decodeReportAnalysis, type ReportAnalysis } from "../analysis-contract";
import { ReportDetail, ReportDetailScreen } from "../components/report-detail";
import { suggestionGoalId } from "../goal-plan";
import {
  useAdoptReportSuggestion,
  useGenerateReport,
  useReportGoals,
  useStoredReport,
} from "../hooks";
import { reportsText as copy } from "../labels";
import type { StoredReport } from "../repository";
import { reportSnapshotSchema, type ReportSnapshot } from "../snapshot";

jest.mock("@/db/client", () => ({ db: {}, sqlite: {} }));
jest.mock("@/components/dialog", () => ({ showDialog: jest.fn() }));

jest.mock("expo-router", () => {
  const push = jest.fn();
  return { useRouter: () => ({ push }), __push: push };
});

jest.mock("react-native-gifted-charts", () => ({
  BarChart: () => null,
  LineChart: () => null,
  PieChart: () => null,
}));

jest.mock("../hooks", () => ({
  useAdoptReportSuggestion: jest.fn(),
  useGenerateReport: jest.fn(),
  useReportGoals: jest.fn(),
  useStoredReport: jest.fn(),
}));

const mockUseReportGoals = jest.mocked(useReportGoals);
const mockUseAdopt = jest.mocked(useAdoptReportSuggestion);
const mockUseGenerateReport = jest.mocked(useGenerateReport);
const mockUseStoredReport = jest.mocked(useStoredReport);
const mockShowDialog = jest.mocked(showDialog);
const mockMutateAsync = jest.fn();
const mockGenerateMutate = jest.fn();
const routerPush = () => (require("expo-router") as { __push: jest.Mock }).__push;

function makeSnapshot(
  overrides: Partial<Record<string, unknown>> = {},
): ReportSnapshot {
  return reportSnapshotSchema.parse({
    period: "month",
    periodKey: "2026-10",
    periodLabel: "2026年10月",
    elapsedDays: 31,
    isPartial: false,
    totals: {
      expenseCents: 35_500,
      incomeCents: 500_000,
      netCents: 464_500,
      savingsRatePct: 92.9,
      expenseCount: 3,
      activeDays: 4,
      dailyAverageCents: 1_145,
      largestExpenseCents: 20_000,
    },
    comparison: {
      expenseCents: 60_000,
      incomeCents: 400_000,
      expenseChangePct: -40.8,
      incomeChangePct: 25,
    },
    categories: [
      { id: "food", name: "餐饮", color: "#F59E0B", icon: "utensils", totalCents: 35_000, pct: 98.6 },
      { id: "__other__", name: "其余 1 个分类", color: "#94A3B8", icon: "package", totalCents: 500, pct: 1.4 },
    ],
    series: [
      { label: "第1周", expenseCents: 30_000 },
      { label: "第2周", expenseCents: 5_500 },
    ],
    previousSeries: [
      { label: "第1周", expenseCents: 40_000 },
      { label: "第2周", expenseCents: 20_000 },
    ],
    weekdayPattern: {
      weekdayExpenseCents: 10_500,
      weekendExpenseCents: 25_000,
      weekdayPct: 29.6,
      weekendPct: 70.4,
    },
    weekdaySeries: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map(
      (label, index) => ({
        weekday: index + 1,
        label,
        totalCents: index === 4 ? 10_000 : index === 5 ? 20_000 : 500,
        count: 1,
        avgCents: index === 4 ? 10_000 : 500,
      }),
    ),
    amountBuckets: [
      { label: "<50元", count: 1, totalCents: 3_000 },
      { label: "50-200元", count: 1, totalCents: 12_500 },
      { label: "200-1000元", count: 1, totalCents: 20_000 },
      { label: "≥1000元", count: 0, totalCents: 0 },
    ],
    topExpenses: [{ category: "餐饮", amountCents: 20_000, weekIndex: 1 }],
    dailyExpenses: [
      { dateKey: "2026-10-02", totalCents: 10_000, count: 1 },
      { dateKey: "2026-10-03", totalCents: 25_500, count: 2 },
    ],
    recurringBreakdown: {
      recurringCents: 10_000,
      discretionaryCents: 25_500,
      recurringPct: 28.2,
      recurringCount: 1,
    },
    budgetExecution: {
      totalBudgetCents: 50_000,
      totalSpentCents: 35_500,
      totalPct: 71,
      categories: [
        {
          categoryId: "food",
          name: "餐饮",
          color: "#F59E0B",
          budgetCents: 30_000,
          spentCents: 35_000,
          pct: 116.7,
        },
      ],
    },
    previousGoalsOutcome: [
      {
        id: "g1",
        title: "工作日午餐目标",
        categoryId: "food",
        categoryName: "餐饮",
        metric: "amount",
        targetCents: 30_000,
        actualCents: 25_000,
        actualCount: 2,
        baselineCents: 35_000,
        achieved: true,
        savedCents: 5_000,
      },
    ],
    ...overrides,
  });
}

function makeAnalysis(overrides: Partial<Record<string, unknown>> = {}): ReportAnalysis {
  return decodeReportAnalysis(
    JSON.stringify({
      headline: "这个月把日子过成了想要的样子",
      mood: {
        label: "松弛感",
        score: 4,
        narrative: "餐饮占大头，但周末没有失控",
      },
      goalReview: "上期目标达成，午餐节奏稳住了",
      insights: [
        {
          category: "餐饮",
          valueId: "self_care",
          emotion: "日常慰藉",
          narrative: "工作日午餐撑起了每一天",
        },
      ],
      dataPoints: [
        { label: "餐饮占比", value: "98.6%", note: "几乎全部支出" },
        { label: "笔数", value: "12 笔", note: "平均每笔 30 元" },
      ],
      suggestions: [
        {
          title: "工作日午餐",
          action: "每周两次自带午餐",
          target: "餐饮≤300元",
          impact: "预计省下180元",
          actionPlan: {
            kind: "set_category_budget",
            categoryName: "餐饮",
            targetCents: 30_000,
            metric: "amount",
          },
        },
        {
          title: "少点外卖",
          action: "本周外卖不超过 2 次",
          target: "外卖≤2次",
          impact: "预计省下80元",
          actionPlan: {
            kind: "track_goal",
            categoryName: "餐饮",
            targetCount: 2,
            metric: "count",
          },
        },
      ],
      savingPotentialYuan: 260,
      ...overrides,
    }),
  );
}

function makeReport(
  options: {
    snapshot?: ReportSnapshot;
    analysis?: ReportAnalysis;
  } = {},
): StoredReport {
  return {
    period: "month",
    periodKey: "2026-10",
    snapshot: options.snapshot ?? makeSnapshot(),
    analysis: options.analysis ?? makeAnalysis(),
    model: "deepseek-chat",
    costMicros: 1_234_567,
    generatedAt: new Date("2026-11-01T08:00:00Z").getTime(),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUseReportGoals.mockReturnValue({ data: [] } as unknown as ReturnType<typeof useReportGoals>);
  mockUseAdopt.mockReturnValue({
    mutateAsync: mockMutateAsync,
  } as unknown as ReturnType<typeof useAdoptReportSuggestion>);
  mockUseGenerateReport.mockReturnValue({
    mutate: mockGenerateMutate,
    isPending: false,
    variables: undefined,
  } as unknown as ReturnType<typeof useGenerateReport>);
  mockUseStoredReport.mockReturnValue({
    isPending: false,
    data: undefined,
  } as unknown as ReturnType<typeof useStoredReport>);
});

describe("ReportDetail", () => {
  it("renders the editorial review with every chart section and no provider names", () => {
    render(<ReportDetail report={makeReport()} />);

    expect(screen.getByText("这个月把日子过成了想要的样子")).toBeTruthy();
    expect(screen.getByText("松弛感")).toBeTruthy();
    expect(screen.getByText(copy.moodTitle)).toBeTruthy();
    expect(screen.getByText(copy.totalExpense)).toBeTruthy();
    expect(screen.getByText(copy.goalsReviewTitle)).toBeTruthy();
    expect(screen.getByText("工作日午餐目标")).toBeTruthy();
    expect(screen.getByText("上期目标达成，午餐节奏稳住了")).toBeTruthy();
    expect(screen.getByText(copy.trendTitle)).toBeTruthy();
    expect(screen.getByText(copy.structureTitle)).toBeTruthy();
    expect(screen.getByText(copy.habitTitle)).toBeTruthy();
    expect(screen.getByText(copy.dataTitle)).toBeTruthy();
    expect(screen.getByText(copy.insightsTitle)).toBeTruthy();
    expect(screen.getByText(copy.suggestionsTitle)).toBeTruthy();
    expect(screen.getByText(copy.adoptBudget)).toBeTruthy();
    expect(screen.getByText(copy.adoptTrack)).toBeTruthy();
    expect(screen.getByText(copy.privacy)).toBeTruthy();
    expect(screen.queryByText(/deepseek/i)).toBeNull();
    expect(screen.getByText(copy.goalAchieved)).toBeTruthy();
  });

  it("confirms inline and adopts a suggestion with one tap", async () => {
    mockMutateAsync.mockResolvedValue({
      goal: { id: "g" },
      budgetApplied: true,
    });
    const report = makeReport();
    render(<ReportDetail report={report} />);

    fireEvent.press(screen.getByText(copy.adoptBudget));
    expect(
      screen.getByText(copy.adoptConfirmBudgetBody("餐饮", "¥300.00")),
    ).toBeTruthy();
    fireEvent.press(screen.getByText(copy.adoptConfirmBudgetAction));

    await waitFor(() =>
      expect(mockMutateAsync).toHaveBeenCalledWith({
        snapshot: report.snapshot,
        suggestion: expect.objectContaining({ title: "工作日午餐" }),
      }),
    );
  });

  it("shows adopted and tracked badges for goals already stored for the next period", () => {
    const report = makeReport();
    const [budgetSuggestion, trackSuggestion] = report.analysis.suggestions;
    const budgetId = suggestionGoalId(report.snapshot, budgetSuggestion!);
    const trackId = suggestionGoalId(report.snapshot, trackSuggestion!);
    mockUseReportGoals.mockReturnValue({
      data: [
        {
          id: budgetId,
          targetPeriod: "month",
          targetPeriodKey: "2026-11",
          budgetId: "budget-1",
          title: "工作日午餐",
        },
        {
          id: trackId,
          targetPeriod: "month",
          targetPeriodKey: "2026-11",
          title: "少点外卖",
        },
      ],
    } as unknown as ReturnType<typeof useReportGoals>);

    render(<ReportDetail report={report} />);

    expect(screen.getByText(copy.adoptedBudget, { exact: false })).toBeTruthy();
    expect(screen.getByText(copy.adoptedTrack, { exact: false })).toBeTruthy();
    expect(screen.queryByText(copy.adoptBudget)).toBeNull();
  });

  it("switches a monthly report between the trend curve and the local calendar heatmap", () => {
    render(<ReportDetail report={makeReport()} />);
    expect(screen.getByText(copy.trendPrimary)).toBeTruthy();
    fireEvent.press(screen.getByLabelText(copy.trendTabCalendar));
    expect(screen.queryByText(copy.trendPrimary)).toBeNull();
  });

  it("drills down from an insight category to filtered transactions", () => {
    render(<ReportDetail report={makeReport()} />);
    fireEvent.press(screen.getByLabelText(`餐饮 ${copy.historyOpen}`));
    expect(routerPush()).toHaveBeenCalledWith(
      expect.objectContaining({
        pathname: "/transactions",
        params: expect.objectContaining({
          type: "expense",
          categoryId: "food",
          includeChildren: "1",
          title: "餐饮",
        }),
      }),
    );
  });

  it("asks for confirmation before billed regeneration and shows the inline cost hint", () => {
    const report = makeReport();
    mockUseStoredReport.mockReturnValue({
      isPending: false,
      data: report,
    } as unknown as ReturnType<typeof useStoredReport>);

    render(<ReportDetailScreen period="month" periodKey="2026-10" />);

    expect(screen.getByText(copy.regenerateHint)).toBeTruthy();
    expect(screen.getByLabelText(copy.regenerate).props.accessibilityHint).toBe(
      copy.regenerateHint,
    );

    fireEvent.press(screen.getByLabelText(copy.regenerate));

    expect(mockShowDialog).toHaveBeenCalledTimes(1);
    expect(mockGenerateMutate).not.toHaveBeenCalled();
    const [title, message, buttons] = mockShowDialog.mock.calls[0]!;
    expect(title).toBe(copy.regenerate);
    expect(message).toBe(copy.regenerateHint);
    const confirm = (buttons as { text: string; onPress?: () => void }[]).find(
      (button) => button.text === copy.regenerateConfirm,
    );
    expect(confirm).toBeTruthy();
    confirm!.onPress?.();

    expect(mockGenerateMutate).toHaveBeenCalledWith({
      period: "month",
      key: "2026-10",
    });
  });

  it("renders legacy v3 stored rows gracefully without actionPlan or goalReview", () => {
    const legacySnapshot = reportSnapshotSchema.parse({
      period: "month",
      periodKey: "2026-09",
      periodLabel: "2026年9月",
      elapsedDays: 30,
      isPartial: false,
      totals: {
        expenseCents: 10_000,
        incomeCents: 0,
        netCents: -10_000,
        savingsRatePct: null,
        expenseCount: 1,
        activeDays: 1,
        dailyAverageCents: 333,
        largestExpenseCents: 10_000,
      },
      comparison: {
        expenseCents: 0,
        incomeCents: 0,
        expenseChangePct: null,
        incomeChangePct: null,
      },
      categories: [
        { id: "food", name: "餐饮", color: "#F59E0B", icon: "utensils", totalCents: 10_000, pct: 100 },
      ],
      series: [{ label: "第1周", expenseCents: 10_000 }],
      weekdayPattern: {
        weekdayExpenseCents: 10_000,
        weekendExpenseCents: 0,
        weekdayPct: 100,
        weekendPct: 0,
      },
      amountBuckets: [{ label: "<50元", count: 0, totalCents: 0 }],
      topExpenses: [{ category: "餐饮", amountCents: 10_000, weekIndex: 1 }],
    });
    const legacyAnalysis = makeAnalysis({
      goalReview: undefined,
      suggestions: [
        {
          title: "旧版建议",
          action: "每周自带两次午餐",
          target: "本月外卖≤8次",
          impact: "预计省下 100 元",
        },
      ],
    });
    render(
      <ReportDetail
        report={makeReport({ snapshot: legacySnapshot, analysis: legacyAnalysis })}
      />,
    );
    expect(screen.queryByText(copy.goalsReviewTitle)).toBeNull();
    expect(screen.getByText("旧版建议")).toBeTruthy();
    expect(screen.getByText(copy.adoptTrack)).toBeTruthy();
  });
});
