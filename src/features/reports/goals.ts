import { and, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { asyncDb } from "@/db/async-query";
import { categories, transactions } from "@/db/schema";
import { getSetting, setSetting } from "@/db/settings";
import { upsertBudget } from "@/features/budgets/repository";
import { expenseAmount } from "@/features/transactions/filters";
import type { DateRange } from "@/lib/analytics-range";
import type { ReportAnalysisItem } from "./analysis-contract";
import {
  goalIdFor,
  nextPeriodKeyFor,
  parseGoalStore,
  REPORT_GOALS_SETTING_KEY,
  resolveActionPlan,
  type ReportGoal,
  type ReportGoalStore,
} from "./goal-plan";
import type { ReportPeriod, ReportSnapshot } from "./snapshot";

export {
  isBudgetPlan,
  nextPeriodKeyFor,
  parseGoalStore,
  REPORT_GOALS_SETTING_KEY,
  reportGoalSchema,
  reportGoalStoreSchema,
  resolveActionPlan,
  suggestionGoalId,
  type ReportGoal,
  type ReportGoalKind,
  type ReportGoalMetric,
  type ReportGoalStore,
  type ResolvedActionPlan,
} from "./goal-plan";

/** All adopted goals, keyed by id. Corrupt settings fall back to an empty store. */
export async function loadReportGoals(): Promise<ReportGoalStore> {
  const raw = await getSetting<unknown>(REPORT_GOALS_SETTING_KEY);
  return parseGoalStore(raw);
}

/** Adopted goals newest first, for list/UIs. */
export async function listReportGoals(): Promise<ReportGoal[]> {
  const store = await loadReportGoals();
  return Object.values(store).sort((left, right) => right.createdAt - left.createdAt);
}

export type AdoptSuggestionResult = {
  goal: ReportGoal;
  /** True when a next-period budget row was actually written. */
  budgetApplied: boolean;
  /** Envelope validation message when the budget could not be written. */
  budgetError?: string;
};

function baselineCentsFor(
  snapshot: ReportSnapshot,
  plan: ReturnType<typeof resolveActionPlan>,
): number | undefined {
  if (plan.categoryId) {
    return snapshot.categories.find((row) => row.id === plan.categoryId)?.totalCents;
  }
  return snapshot.totals.expenseCents;
}

/**
 * One-tap adoption of a report suggestion:
 * - budget plans upsert the next period's budget (category or total) and record the goal;
 * - track-only plans (or budgets without a usable target) only record the goal.
 * A rejected budget validation never loses the goal: `budgetError` surfaces why.
 */
export async function adoptReportSuggestion(
  snapshot: ReportSnapshot,
  suggestion: ReportAnalysisItem,
  now: number = Date.now(),
): Promise<AdoptSuggestionResult> {
  const plan = resolveActionPlan(snapshot, suggestion);
  const targetPeriod: ReportPeriod = snapshot.period;
  const targetPeriodKey = nextPeriodKeyFor(snapshot.period, snapshot.periodKey);
  const id = goalIdFor(snapshot.period, snapshot.periodKey, plan);
  let budgetId: string | undefined;
  let budgetError: string | undefined;

  if (plan.kind !== "track_goal" && plan.targetCents != null) {
    try {
      budgetId = await upsertBudget({
        period: targetPeriod,
        categoryId: plan.kind === "set_total_budget" ? null : plan.categoryId,
        amount: plan.targetCents,
        alertPct: 80,
      });
    } catch (error) {
      budgetError = error instanceof Error ? error.message : String(error);
    }
  }

  const baselineCents = baselineCentsFor(snapshot, plan);
  const goal: ReportGoal = {
    id,
    sourcePeriod: snapshot.period,
    sourcePeriodKey: snapshot.periodKey,
    targetPeriod,
    targetPeriodKey,
    title: suggestion.title,
    categoryId: plan.kind === "set_total_budget" ? null : plan.categoryId,
    categoryName: plan.kind === "set_total_budget" ? null : plan.categoryName,
    metric: plan.metric,
    ...(plan.targetCents != null ? { targetCents: plan.targetCents } : {}),
    ...(plan.targetCount != null ? { targetCount: plan.targetCount } : {}),
    ...(baselineCents != null ? { baselineCents } : {}),
    ...(budgetId ? { budgetId } : {}),
    createdAt: now,
  };
  const store = await loadReportGoals();
  store[id] = goal;
  await setSetting(REPORT_GOALS_SETTING_KEY, store);
  return {
    goal,
    budgetApplied: Boolean(budgetId),
    ...(budgetError ? { budgetError } : {}),
  };
}

export type PreviousGoalOutcome = {
  id: string;
  title: string;
  categoryId: string | null;
  categoryName: string | null;
  metric: "amount" | "count";
  targetCents?: number;
  targetCount?: number;
  actualCents: number;
  actualCount: number;
  baselineCents?: number;
  achieved: boolean;
  savedCents: number;
};

function inRange(range: DateRange) {
  return and(
    sql`${transactions.dateKey} >= ${range.start}`,
    sql`${transactions.dateKey} <= ${range.end}`,
  );
}

/**
 * Locally evaluates goals adopted from earlier reports that target this period. Uses the same
 * top-level category rollup as the report snapshot and budget execution so a goal on a parent
 * category counts its children; `categoryId = null` evaluates total expense.
 */
export async function evaluateGoalsForPeriod(
  period: ReportPeriod,
  periodKey: string,
  range: DateRange,
): Promise<PreviousGoalOutcome[]> {
  const store = await loadReportGoals();
  const goals = Object.values(store)
    .filter(
      (goal) =>
        goal.targetPeriod === period && goal.targetPeriodKey === periodKey,
    )
    .sort((left, right) => left.createdAt - right.createdAt);
  if (goals.length === 0) return [];

  const parentCategory = alias(categories, "goal_parent_category");
  const groupId = sql<string>`COALESCE(${parentCategory.id}, ${categories.id})`;
  const rows = await asyncDb
    .select({
      categoryId: groupId,
      totalCents: sql<number>`COALESCE(SUM(${expenseAmount()}), 0)`.mapWith(Number),
      count: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'expense' THEN 1 ELSE 0 END), 0)`.mapWith(Number),
    })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(parentCategory, eq(categories.parentId, parentCategory.id))
    .where(inRange(range))
    .groupBy(groupId);

  const byCategory = new Map<string, { totalCents: number; count: number }>();
  let totalCents = 0;
  let totalCount = 0;
  for (const row of rows) {
    totalCents += row.totalCents;
    totalCount += row.count;
    if (row.categoryId) {
      byCategory.set(row.categoryId, {
        totalCents: row.totalCents,
        count: row.count,
      });
    }
  }

  return goals.map((goal) => {
    const stat = goal.categoryId
      ? (byCategory.get(goal.categoryId) ?? { totalCents: 0, count: 0 })
      : { totalCents, count: totalCount };
    const actualCents = stat.totalCents;
    const actualCount = stat.count;
    let achieved = false;
    let savedCents = 0;
    if (goal.metric === "amount") {
      if (goal.targetCents != null) {
        achieved = actualCents <= goal.targetCents;
        savedCents = Math.max(0, goal.targetCents - actualCents);
      } else if (goal.baselineCents != null) {
        achieved = actualCents < goal.baselineCents;
        savedCents = Math.max(0, goal.baselineCents - actualCents);
      }
    } else {
      if (goal.targetCount != null) {
        achieved = actualCount <= goal.targetCount;
      }
      if (goal.baselineCents != null) {
        savedCents = Math.max(0, goal.baselineCents - actualCents);
      }
    }
    return {
      id: goal.id,
      title: goal.title,
      categoryId: goal.categoryId,
      categoryName: goal.categoryName,
      metric: goal.metric,
      ...(goal.targetCents != null ? { targetCents: goal.targetCents } : {}),
      ...(goal.targetCount != null ? { targetCount: goal.targetCount } : {}),
      actualCents,
      actualCount,
      ...(goal.baselineCents != null ? { baselineCents: goal.baselineCents } : {}),
      achieved,
      savedCents,
    };
  });
}
