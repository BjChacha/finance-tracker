import { and, asc, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import { asyncDb } from "@/db/async-query";
import { categories, transactions } from "@/db/schema";
import { budgetStatus } from "@/features/budgets/repository";
import { categoryBreakdown } from "@/features/stats/repository";
import { expenseAmount, incomeAmount } from "@/features/transactions/filters";
import { resolvePeriod, type PeriodSelection } from "@/lib/analytics-range";
import {
  dayjs,
  formatPeriodTitle,
  periodRange,
  todayKey,
  type BudgetPeriod,
} from "@/lib/date";
import { evaluateGoalsForPeriod } from "./goals";
import { reportsText } from "./labels";

/** Reports share the budget period vocabulary: calendar month, quarter and year. */
export type ReportPeriod = BudgetPeriod;

const CATEGORY_LIMIT = 8;
const TOP_EXPENSE_LIMIT = 8;

const centsSchema = z.number().int().nonnegative();
const shareSchema = z.number().min(0).max(100);
const pctSchema = z.number().min(0);

const seriesPointSchema = z.object({
  label: z.string().min(1),
  expenseCents: centsSchema,
});

const defaultRecurringBreakdown = {
  recurringCents: 0,
  discretionaryCents: 0,
  recurringPct: 0,
  recurringCount: 0,
};

const defaultBudgetExecution: ReportSnapshotBudgetExecution = {
  totalBudgetCents: 0,
  totalSpentCents: 0,
  totalPct: 0,
  categories: [],
};

type ReportSnapshotBudgetExecution = {
  totalBudgetCents: number;
  totalSpentCents: number;
  totalPct: number;
  categories: {
    categoryId: string;
    name: string;
    color: string;
    budgetCents: number;
    spentCents: number;
    pct: number;
  }[];
};

/**
 * Persisted snapshot contract. Everything here is safe to show locally. Only the explicit
 * whitelist in `llm-payload` leaves the device, and that whitelist deliberately excludes
 * `dailyExpenses` (exact calendar dates stay strictly local).
 *
 * Dimension fields (`previousSeries`, `dailyExpenses`, `weekdaySeries`, `recurringBreakdown`,
 * `budgetExecution`, `previousGoalsOutcome`, `incomeSeries`) are optional/defaulted so archived
 * snapshots written by older contracts still parse and render gracefully.
 */
export const reportSnapshotSchema = z.object({
  period: z.enum(["month", "quarter", "year"]),
  periodKey: z.string().min(1),
  periodLabel: z.string().min(1),
  elapsedDays: z.number().int().positive(),
  isPartial: z.boolean(),
  totals: z.object({
    expenseCents: centsSchema,
    incomeCents: centsSchema,
    netCents: z.number().int(),
    savingsRatePct: z.number().nullable(),
    expenseCount: centsSchema,
    activeDays: centsSchema,
    dailyAverageCents: centsSchema,
    largestExpenseCents: centsSchema,
  }),
  comparison: z.object({
    expenseCents: centsSchema,
    incomeCents: centsSchema,
    expenseChangePct: z.number().nullable(),
    incomeChangePct: z.number().nullable(),
  }),
  categories: z.array(
    z.object({
      /** Real category id; "__other__" for the aggregated tail. */
      id: z.string().min(1),
      name: z.string().min(1),
      /** Theme-independent category color from the user's own category. */
      color: z.string().min(1),
      /** Icon key resolved by the renderer (see lib/iconResolvers). */
      icon: z.string().min(1),
      totalCents: centsSchema,
      pct: shareSchema,
    }),
  ),
  series: z.array(seriesPointSchema),
  weekdayPattern: z.object({
    weekdayExpenseCents: centsSchema,
    weekendExpenseCents: centsSchema,
    weekdayPct: shareSchema,
    weekendPct: shareSchema,
  }),
  amountBuckets: z.array(
    z.object({ label: z.string().min(1), count: centsSchema, totalCents: centsSchema }),
  ),
  topExpenses: z.array(
    z.object({
      category: z.string().min(1),
      amountCents: centsSchema,
      weekIndex: z.number().int().positive(),
    }),
  ),
  /** Previous period's matching curve (same elapsed span) for the ghost comparison line. */
  previousSeries: z.array(seriesPointSchema).default([]),
  /**
   * Exact-date daily spend for monthly reports only, powering the local calendar heatmap.
   * STRICTLY local: never included in the LLM payload.
   */
  dailyExpenses: z
    .array(
      z.object({
        dateKey: z.string().min(1),
        totalCents: centsSchema,
        count: centsSchema,
      }),
    )
    .default([]),
  /** Mon–Sun breakdown (weekday 1 = Monday .. 7 = Sunday). */
  weekdaySeries: z
    .array(
      z.object({
        weekday: z.number().int().min(1).max(7),
        label: z.string().min(1),
        totalCents: centsSchema,
        count: centsSchema,
        avgCents: centsSchema,
      }),
    )
    .default([]),
  /** Fixed (recurring rule) vs discretionary spending split. */
  recurringBreakdown: z
    .object({
      recurringCents: centsSchema,
      discretionaryCents: centsSchema,
      recurringPct: shareSchema,
      recurringCount: centsSchema,
    })
    .default(defaultRecurringBreakdown),
  /** Active budgets configured for the report's period type, evaluated over the period. */
  budgetExecution: z
    .object({
      totalBudgetCents: centsSchema,
      totalSpentCents: centsSchema,
      totalPct: pctSchema,
      categories: z.array(
        z.object({
          categoryId: z.string().min(1),
          name: z.string().min(1),
          color: z.string().min(1),
          budgetCents: centsSchema,
          spentCents: centsSchema,
          pct: pctSchema,
        }),
      ),
    })
    .default(defaultBudgetExecution),
  /** Goals adopted from earlier reports that target this period, evaluated locally. */
  previousGoalsOutcome: z
    .array(
      z.object({
        id: z.string().min(1),
        title: z.string().min(1),
        categoryId: z.string().min(1).nullable(),
        categoryName: z.string().min(1).nullable(),
        metric: z.enum(["amount", "count"]),
        targetCents: centsSchema.optional(),
        targetCount: centsSchema.optional(),
        actualCents: centsSchema,
        actualCount: centsSchema,
        baselineCents: centsSchema.optional(),
        achieved: z.boolean(),
        savedCents: centsSchema,
      }),
    )
    .default([]),
  /** 12-month income vs expense for yearly reports (CompareBarChart). */
  incomeSeries: z
    .array(
      z.object({
        label: z.string().min(1),
        incomeCents: centsSchema,
        expenseCents: centsSchema,
      }),
    )
    .default([]),
});

export type ReportSnapshot = z.infer<typeof reportSnapshotSchema>;
export type ReportTotals = ReportSnapshot["totals"];
export type ReportSeriesPoint = ReportSnapshot["series"][number];

function sharePct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function changePct(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function inRange(range: { start: string; end: string }) {
  return and(
    sql`${transactions.dateKey} >= ${range.start}`,
    sql`${transactions.dateKey} <= ${range.end}`,
  );
}

const AMOUNT_BUCKET_INDEX = sql<number>`CASE
  WHEN ${transactions.amountBaseCents} < 5000 THEN 0
  WHEN ${transactions.amountBaseCents} < 20000 THEN 1
  WHEN ${transactions.amountBaseCents} < 100000 THEN 2
  ELSE 3 END`;

const AMOUNT_BUCKET_LABELS = [
  reportsText.amountBucketSmall,
  reportsText.amountBucketMedium,
  reportsText.amountBucketLarge,
  reportsText.amountBucketHuge,
];

const WEEKDAY_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] as const;

const parentCategory = alias(categories, "report_parent_category");

type DailyExpense = { dateKey: string; expenseCents: number; count?: number };

/**
 * Weekly buckets for month/quarter and calendar months for a year. Labels are period-relative,
 * so no transaction date ever leaves the device via this series.
 */
function buildSeries(
  daily: DailyExpense[],
  period: ReportPeriod,
  start: string,
  elapsedDays: number,
): ReportSeriesPoint[] {
  if (period === "year") {
    const months = Array.from({ length: 12 }, (_, index) => ({
      label: `${index + 1}月`,
      expenseCents: 0,
    }));
    for (const row of daily) {
      const bucket = months[Number(row.dateKey.slice(5, 7)) - 1];
      if (bucket) bucket.expenseCents += row.expenseCents;
    }
    return months;
  }
  const weekCount = Math.max(1, Math.ceil(elapsedDays / 7));
  const weeks = Array.from({ length: weekCount }, (_, index) => ({
    label: `第${index + 1}周`,
    expenseCents: 0,
  }));
  for (const row of daily) {
    const offset = dayjs(row.dateKey).diff(dayjs(start), "day");
    const index = Math.min(Math.max(Math.floor(offset / 7), 0), weekCount - 1);
    const week = weeks[index];
    if (week) week.expenseCents += row.expenseCents;
  }
  return weeks;
}

/**
 * Builds the redacted aggregate for one period. The previous period is compared over the same
 * elapsed span (see `resolvePeriod`), so a partial current month is never compared to a full one.
 */
export async function buildReportSnapshot(
  selection: PeriodSelection,
  today: string = todayKey(),
): Promise<ReportSnapshot> {
  const { range, comparison, elapsedDays } = resolvePeriod(selection, today);
  const [, fullEnd] = periodRange(selection.period, selection.key);

  // 以下查询只依赖 range / comparison，彼此独立：一次性发起，全部在只读异步连接上并行执行，
  // 后续按使用顺序 await 已就绪的结果（原先串行 10 余次往返会让报告首屏白屏更久）。
  const currentQuery = Promise.resolve(asyncDb
    .select({
      expenseCents: sql<number>`COALESCE(SUM(${expenseAmount()}), 0)`.mapWith(Number),
      incomeCents: sql<number>`COALESCE(SUM(${incomeAmount()}), 0)`.mapWith(Number),
      expenseCount: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'expense' THEN 1 ELSE 0 END), 0)`.mapWith(
        Number,
      ),
      activeDays: sql<number>`COUNT(DISTINCT CASE WHEN ${expenseAmount()} > 0 THEN ${transactions.dateKey} END)`.mapWith(
        Number,
      ),
      largestExpenseCents: sql<number>`COALESCE(MAX(CASE WHEN ${transactions.type} = 'expense' THEN ${transactions.amountBaseCents} ELSE 0 END), 0)`.mapWith(
        Number,
      ),
    })
    .from(transactions)
    .where(inRange(range)));

  const previousQuery = Promise.resolve(asyncDb
    .select({
      expenseCents: sql<number>`COALESCE(SUM(${expenseAmount()}), 0)`.mapWith(Number),
      incomeCents: sql<number>`COALESCE(SUM(${incomeAmount()}), 0)`.mapWith(Number),
    })
    .from(transactions)
    .where(inRange(comparison)));

  const dailyQuery = Promise.resolve(asyncDb
    .select({
      dateKey: transactions.dateKey,
      expenseCents: sql<number>`COALESCE(SUM(${expenseAmount()}), 0)`.mapWith(Number),
      count: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'expense' THEN 1 ELSE 0 END), 0)`.mapWith(
        Number,
      ),
    })
    .from(transactions)
    .where(inRange(range))
    .groupBy(transactions.dateKey)
    .orderBy(asc(transactions.dateKey)));

  const previousDailyQuery = Promise.resolve(asyncDb
    .select({
      dateKey: transactions.dateKey,
      expenseCents: sql<number>`COALESCE(SUM(${expenseAmount()}), 0)`.mapWith(Number),
    })
    .from(transactions)
    .where(inRange(comparison))
    .groupBy(transactions.dateKey)
    .orderBy(asc(transactions.dateKey)));

  const slicesQuery = categoryBreakdown(range, "expense");

  const bucketRowsQuery = Promise.resolve(asyncDb
    .select({
      bucket: AMOUNT_BUCKET_INDEX,
      count: sql<number>`COUNT(*)`.mapWith(Number),
      totalCents: sql<number>`COALESCE(SUM(${transactions.amountBaseCents}), 0)`.mapWith(
        Number,
      ),
    })
    .from(transactions)
    .where(and(inRange(range), eq(transactions.type, "expense")))
    .groupBy(AMOUNT_BUCKET_INDEX));

  const topRowsQuery = Promise.resolve(asyncDb
    .select({
      category: sql<string>`COALESCE(${parentCategory.name}, ${categories.name}, ${reportsText.uncategorized})`,
      amountCents: transactions.amountBaseCents,
      dateKey: transactions.dateKey,
    })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(parentCategory, eq(categories.parentId, parentCategory.id))
    .where(and(inRange(range), eq(transactions.type, "expense")))
    .orderBy(desc(transactions.amountBaseCents))
    .limit(TOP_EXPENSE_LIMIT));

  const recurringQuery = Promise.resolve(asyncDb
    .select({
      recurringCents: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.recurringRuleId} IS NOT NULL THEN ${expenseAmount()} ELSE 0 END), 0)`.mapWith(
        Number,
      ),
      discretionaryCents: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.recurringRuleId} IS NULL THEN ${expenseAmount()} ELSE 0 END), 0)`.mapWith(
        Number,
      ),
      recurringCount: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.recurringRuleId} IS NOT NULL AND ${transactions.type} = 'expense' THEN 1 ELSE 0 END), 0)`.mapWith(
        Number,
      ),
    })
    .from(transactions)
    .where(inRange(range)));

  const budgetQuery = budgetStatus(selection.period, selection.key, today);
  const previousGoalsOutcomeQuery = evaluateGoalsForPeriod(
    selection.period,
    selection.key,
    range,
  );
  const monthKey = sql<string>`substr(${transactions.dateKey}, 6, 2)`;
  const monthRowsQuery: Promise<Array<{ month: string; incomeCents: number; expenseCents: number }>> =
    selection.period === "year"
      ? Promise.resolve(
          asyncDb
            .select({
              month: monthKey,
              incomeCents: sql<number>`COALESCE(SUM(${incomeAmount()}), 0)`.mapWith(Number),
              expenseCents: sql<number>`COALESCE(SUM(${expenseAmount()}), 0)`.mapWith(Number),
            })
            .from(transactions)
            .where(inRange(range))
            .groupBy(monthKey),
        )
      : Promise.resolve([]);

  const [current] = await currentQuery;

  const [previous] = await previousQuery;

  const daily = await dailyQuery;

  const previousDaily = await previousDailyQuery;
  const previousElapsedDays = Math.max(
    1,
    dayjs(comparison.end).diff(dayjs(comparison.start), "day") + 1,
  );

  const slices = await slicesQuery;
  const topSlices = slices.slice(0, CATEGORY_LIMIT);
  const remainingSlices = slices.slice(CATEGORY_LIMIT);
  const categoryTotal = slices.reduce((sum, row) => sum + row.total, 0);
  const categoryShares: ReportSnapshot["categories"] = topSlices.map((row) => ({
    id: row.categoryId,
    name: row.name,
    color: row.color,
    icon: row.icon,
    totalCents: row.total,
    pct: sharePct(row.total, categoryTotal),
  }));
  if (remainingSlices.length > 0) {
    const restTotal = remainingSlices.reduce((sum, row) => sum + row.total, 0);
    categoryShares.push({
      id: "__other__",
      name: reportsText.otherCategories(remainingSlices.length),
      color: "#94A3B8",
      icon: "package",
      totalCents: restTotal,
      pct: sharePct(restTotal, categoryTotal),
    });
  }

  const bucketRows = await bucketRowsQuery;
  const amountBuckets = AMOUNT_BUCKET_LABELS.map((label, index) => {
    const row = bucketRows.find((entry) => Number(entry.bucket) === index);
    return { label, count: row?.count ?? 0, totalCents: row?.totalCents ?? 0 };
  });

  const topRows = await topRowsQuery;

  let weekdayExpenseCents = 0;
  let weekendExpenseCents = 0;
  for (const row of daily) {
    const day = dayjs(row.dateKey).day();
    if (day === 0 || day === 6) weekendExpenseCents += row.expenseCents;
    else weekdayExpenseCents += row.expenseCents;
  }
  const observedTotal = weekdayExpenseCents + weekendExpenseCents;

  const weekdayTotals = Array.from({ length: 7 }, () => ({ totalCents: 0, count: 0 }));
  for (const row of daily) {
    const day = dayjs(row.dateKey).day();
    const index = day === 0 ? 6 : day - 1;
    const bucket = weekdayTotals[index]!;
    bucket.totalCents += row.expenseCents;
    bucket.count += row.count ?? 0;
  }
  const weekdaySeries = weekdayTotals.map((bucket, index) => ({
    weekday: index + 1,
    label: WEEKDAY_LABELS[index]!,
    totalCents: bucket.totalCents,
    count: bucket.count,
    avgCents: bucket.count > 0 ? Math.round(bucket.totalCents / bucket.count) : 0,
  }));

  const [recurring] = await recurringQuery;
  const recurringCents = recurring?.recurringCents ?? 0;
  const discretionaryCents = recurring?.discretionaryCents ?? 0;

  const expenseCents = current?.expenseCents ?? 0;
  const incomeCents = current?.incomeCents ?? 0;

  const budget = await budgetQuery;
  const budgetExecution: ReportSnapshotBudgetExecution = {
    totalBudgetCents: budget.total?.amount ?? 0,
    totalSpentCents: budget.total?.spent ?? expenseCents,
    totalPct: budget.total?.pct ?? 0,
    categories: budget.categories.map((item) => ({
      categoryId: item.categoryId ?? item.budgetId,
      name: item.name,
      color: item.color ?? "#94A3B8",
      budgetCents: item.amount,
      spentCents: item.spent,
      pct: item.pct,
    })),
  };

  const previousGoalsOutcome = await previousGoalsOutcomeQuery;

  let incomeSeries: ReportSnapshot["incomeSeries"] = [];
  if (selection.period === "year") {
    const monthRows = await monthRowsQuery;
    incomeSeries = Array.from({ length: 12 }, (_, index) => {
      const month = String(index + 1).padStart(2, "0");
      const row = monthRows.find((entry) => entry.month === month);
      return {
        label: `${index + 1}月`,
        incomeCents: row?.incomeCents ?? 0,
        expenseCents: row?.expenseCents ?? 0,
      };
    });
  }

  const dailyExpenses =
    selection.period === "month"
      ? daily
          .filter((row) => row.expenseCents > 0 || row.count > 0)
          .map((row) => ({
            dateKey: row.dateKey,
            totalCents: row.expenseCents,
            count: row.count,
          }))
      : [];

  return reportSnapshotSchema.parse({
    period: selection.period,
    periodKey: selection.key,
    periodLabel: formatPeriodTitle(selection.period, selection.key),
    elapsedDays,
    isPartial: fullEnd > today,
    totals: {
      expenseCents,
      incomeCents,
      netCents: incomeCents - expenseCents,
      savingsRatePct:
        incomeCents > 0
          ? Math.round(((incomeCents - expenseCents) / incomeCents) * 1000) / 10
          : null,
      expenseCount: current?.expenseCount ?? 0,
      activeDays: current?.activeDays ?? 0,
      dailyAverageCents: Math.round(expenseCents / elapsedDays),
      largestExpenseCents: current?.largestExpenseCents ?? 0,
    },
    comparison: {
      expenseCents: previous?.expenseCents ?? 0,
      incomeCents: previous?.incomeCents ?? 0,
      expenseChangePct: changePct(expenseCents, previous?.expenseCents ?? 0),
      incomeChangePct: changePct(incomeCents, previous?.incomeCents ?? 0),
    },
    categories: categoryShares,
    series: buildSeries(daily, selection.period, range.start, elapsedDays),
    previousSeries: buildSeries(
      previousDaily,
      selection.period,
      comparison.start,
      previousElapsedDays,
    ),
    weekdayPattern: {
      weekdayExpenseCents,
      weekendExpenseCents,
      weekdayPct: sharePct(weekdayExpenseCents, observedTotal),
      weekendPct: sharePct(weekendExpenseCents, observedTotal),
    },
    weekdaySeries,
    amountBuckets,
    topExpenses: topRows.map((row) => ({
      category: row.category,
      amountCents: row.amountCents,
      weekIndex: Math.floor(dayjs(row.dateKey).diff(dayjs(range.start), "day") / 7) + 1,
    })),
    dailyExpenses,
    recurringBreakdown: {
      recurringCents,
      discretionaryCents,
      recurringPct: sharePct(recurringCents, recurringCents + discretionaryCents),
      recurringCount: recurring?.recurringCount ?? 0,
    },
    budgetExecution,
    previousGoalsOutcome,
    incomeSeries,
  });
}
