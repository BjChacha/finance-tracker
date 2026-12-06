import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { budgetStatus } from '@/features/budgets/repository';
import { assetHistoryStart } from '@/features/accounts/history';
import {
  assetHistoryStartOptions,
  categoryBreakdownOptions,
  trendOptions,
  assetHistoryOptions,
} from '@/features/stats/hooks';
import type { TrendGranularity } from '@/features/stats/transform';
import {
  largestExpensesOptions,
  transactionTotalsOptions,
} from '@/features/transactions/hooks';
import { scheduleAfterFrames } from '@/lib/after-frames';
import {
  resolvePeriod,
  selectPeriod,
  type DateRange,
  type PeriodSelection,
} from '@/lib/analytics-range';
import { useTodayKey } from '@/lib/use-today-key';

/**
 * 看板预取：在首屏交互落地后分步让出事件循环，逐条预热「季 / 年 / 全部」的
 * 高频聚合查询；剔除整年按天趋势（365 桶）与全量资产历史，避免冷启动阻塞 JS 线程。
 *
 * 与真实请求共用 options 构造器（同一个 queryKey），不会产生重复计算：
 * 同 key 的并发请求由 react-query 自行去重。
 */

const PREFETCH_START_DELAY_MS = 1_800;

type PrefetchStep = () => Promise<unknown>;

function periodGranularity(period: PeriodSelection['period']): TrendGranularity {
  return period === 'quarter' ? 'week' : 'month';
}

/** 构造一个「有上期可比」视图（季/年）的预取步骤列表 */
function buildComparableSteps(
  qc: QueryClient,
  selection: PeriodSelection,
  today: string,
  options: { includeDailyTrend: boolean },
): PrefetchStep[] {
  const resolved = resolvePeriod(selection, today);
  const { range, comparison } = resolved;
  const granularity = periodGranularity(selection.period);
  const steps: PrefetchStep[] = [
    () => qc.prefetchQuery(transactionTotalsOptions({ range })),
    () => qc.prefetchQuery(transactionTotalsOptions({ range: comparison })),
    () => qc.prefetchQuery(categoryBreakdownOptions(range, 'expense')),
    () => qc.prefetchQuery(categoryBreakdownOptions(comparison, 'expense')),
  ];
  if (options.includeDailyTrend) {
    steps.push(
      () => qc.prefetchQuery(trendOptions('day', range)),
      () => qc.prefetchQuery(trendOptions('day', comparison)),
    );
  }
  steps.push(
    () => qc.prefetchQuery(assetHistoryOptions(range, granularity)),
    () => qc.prefetchQuery(largestExpensesOptions(range)),
    () =>
      qc.prefetchQuery({
        queryKey: ['budget-status', selection.period, selection.key, today],
        queryFn: () => budgetStatus(selection.period, selection.key, today),
      }),
  );
  return steps;
}

/** 构造「全部时间」视图的轻量预取步骤（跳过全量 assetHistory，切入时再按需算） */
function buildAllViewSteps(qc: QueryClient, today: string): PrefetchStep[] {
  let cachedRange: DateRange | null = null;
  const resolveAllRange = async (): Promise<DateRange> => {
    if (cachedRange) return cachedRange;
    const startOptions = assetHistoryStartOptions(today);
    await qc.prefetchQuery(startOptions);
    const start =
      qc.getQueryData<string>(startOptions.queryKey) ??
      (await assetHistoryStart(today));
    cachedRange = { start, end: today };
    return cachedRange;
  };

  return [
    resolveAllRange,
    async () =>
      qc.prefetchQuery(transactionTotalsOptions({ range: await resolveAllRange() })),
    async () =>
      qc.prefetchQuery(
        categoryBreakdownOptions(await resolveAllRange(), 'expense'),
      ),
    async () =>
      qc.prefetchQuery(largestExpensesOptions(await resolveAllRange())),
  ];
}

/** 看板挂载后空闲串行预取，每条之间让出事件循环，不与手势/渲染抢 JS 线程 */
export function useDashboardPrefetch(): void {
  const qc = useQueryClient();
  const today = useTodayKey();
  useEffect(() => {
    let cancelled = false;
    let yieldTimer: ReturnType<typeof setTimeout> | null = null;

    const yieldToEventLoop = () =>
      new Promise<void>((resolve) => {
        yieldTimer = setTimeout(() => {
          yieldTimer = null;
          resolve();
        }, 0);
      });

    const runQueue = async () => {
      const quarter = selectPeriod('quarter', today);
      const year = selectPeriod('year', today);
      const steps: PrefetchStep[] = [
        ...buildComparableSteps(qc, quarter, today, { includeDailyTrend: true }),
        ...buildComparableSteps(qc, year, today, { includeDailyTrend: false }),
        ...buildAllViewSteps(qc, today),
      ];
      for (const step of steps) {
        if (cancelled) return;
        await step().catch(() => {
          // 预取失败不影响看板：真正切换时按正常加载流程重试
        });
        if (cancelled) return;
        await yieldToEventLoop();
      }
    };

    const cancelDeferred = scheduleAfterFrames(PREFETCH_START_DELAY_MS, () => {
      void runQueue();
    });

    return () => {
      cancelled = true;
      cancelDeferred();
      if (yieldTimer !== null) clearTimeout(yieldTimer);
    };
  }, [qc, today]);
}
