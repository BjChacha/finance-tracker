import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PeriodSelection } from "@/lib/analytics-range";
import { useTodayKey } from "@/lib/use-today-key";
import type { ReportAnalysisItem } from "./analysis-contract";
import { generateReport } from "./generate";
import { adoptReportSuggestion, listReportGoals } from "./goals";
import type { ReportGoal } from "./goal-plan";
import { getReport, listReports, type ReportSummary } from "./repository";
import { buildReportSnapshot, type ReportSnapshot } from "./snapshot";

const storedKey = (period: string, periodKey: string) =>
  ["reports", "stored", period, periodKey] as const;

const snapshotKey = (period: string, periodKey: string, today: string) =>
  ["reports", "snapshot", period, periodKey, today] as const;

const listKey = ["reports", "list"] as const;

const goalsKey = ["reports", "goals"] as const;

/** Local aggregates: shown immediately, never billed and safe to view offline. */
export function useReportSnapshot(selection: PeriodSelection) {
  const today = useTodayKey();
  return useQuery({
    queryKey: snapshotKey(selection.period, selection.key, today),
    queryFn: () => buildReportSnapshot(selection),
  });
}

/** The persisted analysis for a period, if one was generated before. */
export function useStoredReport(selection: PeriodSelection) {
  return useQuery({
    queryKey: storedKey(selection.period, selection.key),
    queryFn: () =>
      getReport(selection.period, selection.key, { includeLegacy: true }),
  });
}

/** Persisted history, newest first. Drives the report list and the dashboard card. */
export function useReportList() {
	return useQuery({ queryKey: listKey, queryFn: () => listReports() });
}

/** The newest stored report, or null when nothing has been generated yet. */
export function useLatestReport(): {
	isPending: boolean;
	isError: boolean;
	data: ReportSummary | null;
} {
	const query = useReportList();
	return {
		isPending: query.isPending,
		isError: query.isError,
		data: query.data?.[0] ?? null,
	};
}

/**
 * The selection travels as a mutation variable rather than a captured closure: switching the
 * period mid-flight must not make the new period look busy or inherit the old period's error.
 */
export function useGenerateReport() {
  const queryClient = useQueryClient();
  const today = useTodayKey();
  return useMutation({
    mutationFn: (selection: PeriodSelection) => generateReport(selection),
    onSuccess: (report, selection) => {
      queryClient.setQueryData(
        storedKey(selection.period, selection.key),
        report,
      );
      queryClient.setQueryData(
        snapshotKey(selection.period, selection.key, today),
        report.snapshot,
      );
      void queryClient.invalidateQueries({ queryKey: listKey });
    },
  });
}


/** Locally adopted cross-period goals (stored in settings). */
export function useReportGoals() {
  return useQuery({ queryKey: goalsKey, queryFn: () => listReportGoals() });
}

/** One-tap suggestion adoption: may write the next period's budget and always records the goal. */
export function useAdoptReportSuggestion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      snapshot,
      suggestion,
    }: {
      snapshot: ReportSnapshot;
      suggestion: ReportAnalysisItem;
    }) => adoptReportSuggestion(snapshot, suggestion),
    onSuccess: (result) => {
      queryClient.setQueryData<ReportGoal[]>(goalsKey, (current) => [
        result.goal,
        ...(current ?? []).filter((goal) => goal.id !== result.goal.id),
      ]);
      void queryClient.invalidateQueries({ queryKey: goalsKey });
      void queryClient.invalidateQueries({ queryKey: ["budgets"] });
      void queryClient.invalidateQueries({ queryKey: ["budget-status"] });
    },
  });
}
