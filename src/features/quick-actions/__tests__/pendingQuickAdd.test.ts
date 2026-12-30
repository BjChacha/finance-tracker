import { toQuickAddTransactionHref } from '../pendingQuickAdd';

describe('toQuickAddTransactionHref', () => {
  it('preserves the native handoff payload as route search parameters', () => {
    expect(
      toQuickAddTransactionHref({
        amountCents: 1234,
        currency: 'HKD',
        type: 'income',
        handoffId: 'handoff-1',
      }),
    ).toEqual({
      pathname: '/quick-add-transaction',
      params: {
        amount: '1234',
        currency: 'HKD',
        type: 'income',
        handoffId: 'handoff-1',
      },
    });
  });

  it('omits the default expense type so the form keeps type prediction enabled', () => {
    expect(
      toQuickAddTransactionHref({
        amountCents: 1234,
        currency: 'CNY',
        type: 'expense',
        handoffId: 'handoff-2',
      }),
    ).toEqual({
      pathname: '/quick-add-transaction',
      params: {
        amount: '1234',
        currency: 'CNY',
        handoffId: 'handoff-2',
      },
    });
  });
});
