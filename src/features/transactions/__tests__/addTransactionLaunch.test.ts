import { parseAddTransactionLaunch } from '../addTransactionLaunch';

describe('parseAddTransactionLaunch', () => {
  it('parses valid integer cents and normalizes currency', () => {
    expect(
      parseAddTransactionLaunch({
        amount: '1234',
        currency: ' usd ',
        type: 'income',
        handoffId: 'handoff-1',
      }),
    ).toEqual({
      initialAmountCents: 1234,
      initialCurrency: 'USD',
      initialType: 'income',
      initialTypeExplicit: true,
    });
  });

  it.each([undefined, '', '0', '-1', '1.5', 'invalid'])(
    'falls back to the keypad for invalid amount %s',
    (amount) => {
      expect(parseAddTransactionLaunch({ amount }).initialAmountCents).toBeNull();
    },
  );

  it('uses safe defaults for missing optional parameters', () => {
    expect(parseAddTransactionLaunch({})).toEqual({
      initialAmountCents: null,
      initialCurrency: 'CNY',
      initialType: 'expense',
      initialTypeExplicit: false,
    });
  });

  it('keeps an amount-only launch on the default expense type without locking it', () => {
    expect(parseAddTransactionLaunch({ amount: '1500', currency: 'CNY' })).toEqual({
      initialAmountCents: 1500,
      initialCurrency: 'CNY',
      initialType: 'expense',
      initialTypeExplicit: false,
    });
  });

  it('marks explicit expense/income/transfer types as locked and ignores other values', () => {
    expect(parseAddTransactionLaunch({ type: 'expense' })).toMatchObject({
      initialType: 'expense',
      initialTypeExplicit: true,
    });
    expect(parseAddTransactionLaunch({ type: 'income' })).toMatchObject({
      initialType: 'income',
      initialTypeExplicit: true,
    });
    expect(parseAddTransactionLaunch({ type: 'transfer' })).toMatchObject({
      initialType: 'transfer',
      initialTypeExplicit: true,
    });
    expect(parseAddTransactionLaunch({ type: 'unknown' })).toMatchObject({
      initialType: 'expense',
      initialTypeExplicit: false,
    });
  });
});
