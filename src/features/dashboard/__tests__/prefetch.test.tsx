import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { useDashboardPrefetch } from '../prefetch';

const calls: string[] = [];

jest.mock('@/lib/use-today-key', () => ({ useTodayKey: () => '2026-12-06' }));

jest.mock('@/features/transactions/hooks', () => ({
  transactionTotalsOptions: ({ range }: { range: { start: string; end: string } }) => ({
    queryKey: ['totals', range.start, range.end],
    queryFn: async () => {
      calls.push(`totals:${range.start}..${range.end}`);
      return { income: 0, expense: 0, count: 0 };
    },
  }),
  largestExpensesOptions: (range: { start: string; end: string }) => ({
    queryKey: ['largest', range.start, range.end],
    queryFn: async () => {
      calls.push(`largest:${range.start}..${range.end}`);
      return [];
    },
  }),
}));

jest.mock('@/features/stats/hooks', () => ({
  categoryBreakdownOptions: (range: { start: string; end: string }, type: string) => ({
    queryKey: ['breakdown', range.start, range.end, type],
    queryFn: async () => {
      calls.push(`breakdown:${range.start}..${range.end}`);
      return [];
    },
  }),
  trendOptions: (granularity: string, range: { start: string; end: string }) => ({
    queryKey: ['trend', granularity, range.start, range.end],
    queryFn: async () => {
      calls.push(`trend:${granularity}:${range.start}..${range.end}`);
      return [];
    },
  }),
  assetHistoryOptions: (range: { start: string; end: string }, granularity: string) => ({
    queryKey: ['assetHistory', granularity, range.start, range.end],
    queryFn: async () => {
      calls.push(`assetHistory:${granularity}:${range.start}..${range.end}`);
      return { opening: { netWorth: 0 }, closing: { netWorth: 0 }, accounts: [], points: [] };
    },
  }),
  assetHistoryStartOptions: (today: string) => ({
    queryKey: ['assetHistoryStart', today],
    queryFn: async () => {
      calls.push(`assetHistoryStart:${today}`);
      return '2024-01-01';
    },
  }),
}));

jest.mock('@/features/accounts/history', () => ({
  assetHistoryStart: jest.fn(async () => '2024-01-01'),
}));

jest.mock('@/features/budgets/repository', () => ({
  budgetStatus: jest.fn(async (period: string) => {
    calls.push(`budget:${period}`);
    return { period, periodKey: 'k', total: null, allocation: null, categories: [] };
  }),
}));

function Harness() {
  useDashboardPrefetch();
  return null;
}

function wrap(qc: QueryClient, children: ReactNode) {
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe('useDashboardPrefetch', () => {
  beforeEach(() => {
    calls.length = 0;
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('defers prefetch, skips year daily trend and all-time assetHistory, and yields between steps', async () => {
    const qc = new QueryClient();
    render(wrap(qc, <Harness />));

    // Nothing runs before the two animation frames + 1800ms start delay
    expect(calls).toEqual([]);

    await act(async () => {
      jest.advanceTimersByTime(1900);
    });
    // Flush yielded setTimeout(0) steps one by one
    for (let i = 0; i < 30; i += 1) {
      await act(async () => {
        jest.runOnlyPendingTimers();
        await Promise.resolve();
      });
    }

    // Quarter daily trend is prefetched, but year daily trend (365d) is skipped
    expect(calls.some((c) => c.startsWith('trend:day:2026-10-01'))).toBe(true);
    expect(calls.some((c) => c.startsWith('trend:day:2026-01-01'))).toBe(false);
    expect(calls.some((c) => c.startsWith('trend:day:2025-01-01'))).toBe(false);
    // All-time assetHistory is skipped; quarter/year remain prefetched
    expect(calls.some((c) => c === 'assetHistory:month:2024-01-01..2026-12-06')).toBe(false);
    expect(calls.some((c) => c.startsWith('assetHistory:week:2026-10-01'))).toBe(true);
    expect(calls.some((c) => c.startsWith('assetHistory:month:2026-01-01'))).toBe(true);
  });
});
