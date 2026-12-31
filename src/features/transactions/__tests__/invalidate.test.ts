import type { QueryClient } from '@tanstack/react-query';
import { invalidateTransactionData } from '../invalidate';

describe('invalidateTransactionData', () => {
  it('invalidates the transaction prefix that owns search queries', async () => {
    const invalidateQueries = jest.fn().mockResolvedValue(undefined);
    const queryClient = { invalidateQueries } as unknown as QueryClient;

    await invalidateTransactionData(queryClient);

    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['transactions'] });
  });

  it('fire-and-forgets every query prefix instead of awaiting slow refetches', async () => {
    let settle!: () => void;
    const pending = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const invalidateQueries = jest.fn().mockReturnValue(pending);
    const queryClient = { invalidateQueries } as unknown as QueryClient;

    // 保存/删除流程 await 它：必须在重取完成前就返回，界面才能立即收尾
    const completed = await Promise.race([
      invalidateTransactionData(queryClient).then(() => 'returned'),
      new Promise<string>((resolve) => setTimeout(() => resolve('blocked'), 20)),
    ]);

    expect(completed).toBe('returned');
    const keys = invalidateQueries.mock.calls.map(
      (call) => (call[0] as { queryKey: readonly string[] }).queryKey.join('/'),
    );
    expect(keys).toEqual(
      expect.arrayContaining([
        'transactions',
        'transaction',
        'transactions-summary',
        'account-balances',
        'stats',
        'budget',
        'budgets',
        'budget-status',
        'reports',
        'personal-assets/candidates',
      ]),
    );
    settle();
  });
});
