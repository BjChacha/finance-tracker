import { z } from "zod";
import { shiftPeriodKey } from "@/lib/date";
import type { ReportAnalysisItem } from "./analysis-contract";
import type { ReportPeriod, ReportSnapshot } from "./snapshot";

/** Settings key holding the cross-period goal store. */
export const REPORT_GOALS_SETTING_KEY = "reports.goals.v1";

export type ReportGoalMetric = "amount" | "count";
export type ReportGoalKind = "set_category_budget" | "set_total_budget" | "track_goal";

/**
 * A goal adopted from a report suggestion and evaluated against the following period's real
 * transactions. Stored in settings keyed by `id`; the id is deterministic for a target period so
 * adopting the same suggestion twice updates rather than duplicates it.
 */
export const reportGoalSchema = z.object({
  id: z.string().min(1),
  sourcePeriod: z.enum(["month", "quarter", "year"]),
  sourcePeriodKey: z.string().min(1),
  targetPeriod: z.enum(["month", "quarter", "year"]),
  targetPeriodKey: z.string().min(1),
  title: z.string().min(1),
  categoryId: z.string().min(1).nullable(),
  categoryName: z.string().min(1).nullable(),
  metric: z.enum(["amount", "count"]),
  targetCents: z.number().int().positive().optional(),
  targetCount: z.number().int().positive().optional(),
  baselineCents: z.number().int().nonnegative().optional(),
  budgetId: z.string().min(1).optional(),
  createdAt: z.number().int(),
});

export type ReportGoal = z.infer<typeof reportGoalSchema>;

export const reportGoalStoreSchema = z.record(z.string(), reportGoalSchema);
export type ReportGoalStore = z.infer<typeof reportGoalStoreSchema>;

const EMPTY_GOAL_STORE: ReportGoalStore = {};

export function parseGoalStore(raw: unknown): ReportGoalStore {
  const parsed = reportGoalStoreSchema.safeParse(raw ?? EMPTY_GOAL_STORE);
  return parsed.success ? parsed.data : {};
}

/** The periodKey a report's suggestions apply to: the cycle right after the reported one. */
export function nextPeriodKeyFor(period: ReportPeriod, periodKey: string): string {
  return shiftPeriodKey(period, periodKey, 1);
}

export type ResolvedActionPlan = {
  kind: ReportGoalKind;
  categoryId: string | null;
  categoryName: string | null;
  metric: ReportGoalMetric;
  targetCents?: number;
  targetCount?: number;
};

const NON_CATEGORY_IDS = new Set(["__other__", "__transfer_fees__", "__uncategorized__"]);

/**
 * Resolves a model-authored action plan against real snapshot categories. Only real user
 * category ids are accepted (never the aggregated tail), and a budget plan without a real
 * category or positive target degrades to a track-only goal.
 */
export function resolveActionPlan(
  snapshot: ReportSnapshot,
  suggestion: ReportAnalysisItem,
): ResolvedActionPlan {
  const plan = suggestion.actionPlan ?? { kind: "track_goal" as const, metric: "amount" as const };
  let categoryId: string | null = null;
  let categoryName: string | null = null;
  if (plan.kind !== "set_total_budget" && plan.categoryName) {
    const match = snapshot.categories.find(
      (row) => !NON_CATEGORY_IDS.has(row.id) && row.name === plan.categoryName,
    );
    if (match) {
      categoryId = match.id;
      categoryName = match.name;
    }
  }
  let kind: ReportGoalKind = plan.kind;
  if (kind === "set_category_budget" && (!categoryId || !plan.targetCents)) {
    kind = "track_goal";
  }
  if (kind === "set_total_budget" && !plan.targetCents) {
    kind = "track_goal";
  }
  return {
    kind,
    categoryId,
    categoryName,
    metric: plan.metric,
    ...(plan.targetCents != null ? { targetCents: plan.targetCents } : {}),
    ...(plan.targetCount != null ? { targetCount: plan.targetCount } : {}),
  };
}

/** Stable id for a goal targeting a period; adopting the same target twice updates in place. */
export function goalIdFor(
  period: ReportPeriod,
  periodKey: string,
  plan: Pick<ResolvedActionPlan, "categoryId" | "metric" | "kind">,
): string {
  const targetPeriodKey = nextPeriodKeyFor(period, periodKey);
  const scope = plan.kind === "set_total_budget" || !plan.categoryId ? "total" : plan.categoryId;
  return `rg_${period}_${targetPeriodKey}_${scope}_${plan.metric}`;
}

/** Stable id for the goal a suggestion would create; lets the UI check "already adopted". */
export function suggestionGoalId(
  snapshot: Pick<ReportSnapshot, "period" | "periodKey"> & Partial<Pick<ReportSnapshot, "categories">>,
  suggestion: ReportAnalysisItem,
): string {
  const plan = resolveActionPlan(
    snapshot as ReportSnapshot,
    suggestion,
  );
  return goalIdFor(snapshot.period, snapshot.periodKey, plan);
}

/** Whether a suggestion would set a budget (as opposed to just tracking a behavioural goal). */
export function isBudgetPlan(plan: ResolvedActionPlan): boolean {
  return plan.kind !== "track_goal" && plan.targetCents != null;
}
