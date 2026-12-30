import { toAnalysisInput } from "../llm-payload";
import type { ReportSnapshot } from "../snapshot";

function snapshot(): ReportSnapshot {
  return {
    period: "month",
    periodKey: "2026-10",
    periodLabel: "2026年10月",
    elapsedDays: 18,
    isPartial: true,
    totals: {
      expenseCents: 355_00,
      incomeCents: 500_00,
      netCents: 145_00,
      savingsRatePct: 29,
      expenseCount: 12,
      activeDays: 9,
      dailyAverageCents: 1972,
      largestExpenseCents: 200_00,
    },
    comparison: {
      expenseCents: 600_00,
      incomeCents: 400_00,
      expenseChangePct: -40.8,
      incomeChangePct: 25,
    },
    categories: [
      {
        id: "cat-food",
        name: "餐饮",
        color: "#F59E0B",
        icon: "utensils",
        totalCents: 35_000,
        pct: 98.6,
      },
    ],
    series: [{ label: "第1周", expenseCents: 30_500 }],
    weekdayPattern: {
      weekdayExpenseCents: 10_500,
      weekendExpenseCents: 25_000,
      weekdayPct: 29.6,
      weekendPct: 70.4,
    },
    weekdaySeries: [
      { weekday: 1, label: "周一", totalCents: 5_000, count: 2, avgCents: 2_500 },
      { weekday: 7, label: "周日", totalCents: 20_000, count: 3, avgCents: 6_667 },
    ],
    amountBuckets: [{ label: "50-200元", count: 2, totalCents: 15_000 }],
    topExpenses: [{ category: "餐饮", amountCents: 20_000, weekIndex: 1 }],
    previousSeries: [{ label: "第1周", expenseCents: 66_600 }],
    dailyExpenses: [
      { dateKey: "2026-10-02", totalCents: 10_000, count: 1 },
      { dateKey: "2026-10-03", totalCents: 20_000, count: 1 },
    ],
    recurringBreakdown: {
      recurringCents: 15_000,
      discretionaryCents: 20_500,
      recurringPct: 42.3,
      recurringCount: 2,
    },
    budgetExecution: {
      totalBudgetCents: 400_00,
      totalSpentCents: 355_00,
      totalPct: 88.8,
      categories: [
        {
          categoryId: "cat-food",
          name: "餐饮",
          color: "#F59E0B",
          budgetCents: 300_00,
          spentCents: 350_00,
          pct: 116.7,
        },
      ],
    },
    previousGoalsOutcome: [
      {
        id: "goal-food",
        title: "工作日午餐",
        categoryId: "cat-food",
        categoryName: "餐饮",
        metric: "amount",
        targetCents: 30_000,
        actualCents: 32_500,
        actualCount: 4,
        baselineCents: 35_000,
        achieved: false,
        savedCents: 0,
      },
    ],
    incomeSeries: [{ label: "1月", incomeCents: 400_00, expenseCents: 200_00 }],
  };
}

it("projects an explicit whitelist of aggregate fields", () => {
  const input = toAnalysisInput(snapshot());
  expect(Object.keys(input).sort()).toEqual([
    "amountBuckets",
    "budgetExecution",
    "categories",
    "comparison",
    "currency",
    "elapsedDays",
    "isPartial",
    "periodLabel",
    "periodType",
    "previousGoalsOutcome",
    "recurringBreakdown",
    "series",
    "topExpenses",
    "totals",
    "weekdayPattern",
    "weekdaySeries",
  ]);
});

it("never sends notes, accounts, projects, ids, exact dates or daily expenses", () => {
  const input = toAnalysisInput(snapshot());
  const serialized = JSON.stringify(input);
  expect(serialized).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  // periodKey stays local: only the human label leaves the device.
  expect(serialized).not.toContain("2026-10");
  // The local calendar heatmap (exact dates) and previous-period curve never leave the device.
  expect(serialized).not.toContain("dailyExpenses");
  expect(serialized).not.toContain("previousSeries");
  expect(serialized).not.toContain("incomeSeries");
  expect(serialized).not.toContain("cat-food");
  expect(serialized).not.toContain("goal-food");
  for (const forbidden of [
    '"note"',
    '"account"',
    '"accountId"',
    '"project"',
    '"projectId"',
    '"id"',
    '"dateKey"',
    '"date"',
    '"categoryId"',
  ]) {
    expect(serialized).not.toContain(forbidden);
  }
});

it("converts cents to yuan without changing the amount", () => {
  const input = toAnalysisInput(snapshot());
  expect(input.totals.expenseYuan).toBe(355);
  expect(input.totals.netYuan).toBe(145);
  expect(input.categories[0]?.amountYuan).toBe(350);
  expect(input.series[0]?.expenseYuan).toBe(305);
  expect(input.amountBuckets[0]?.totalYuan).toBe(150);
  expect(input.recurringBreakdown.recurringYuan).toBe(150);
  expect(input.budgetExecution.totalBudgetYuan).toBe(400);
  expect(input.budgetExecution.categories[0]).toEqual({
    name: "餐饮",
    budgetYuan: 300,
    spentYuan: 350,
    pct: 116.7,
  });
  expect(input.weekdaySeries[1]).toEqual({
    weekday: 7,
    label: "周日",
    totalYuan: 200,
    count: 3,
  });
  expect(input.previousGoalsOutcome[0]).toEqual({
    title: "工作日午餐",
    categoryName: "餐饮",
    metric: "amount",
    targetYuan: 300,
    targetCount: null,
    actualYuan: 325,
    actualCount: 4,
    achieved: false,
    savedYuan: 0,
  });
});
