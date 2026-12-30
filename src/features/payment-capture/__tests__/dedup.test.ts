import { findDuplicateTransaction } from '../dedup';

const BASE_TIME = 1_760_000_000_000;

describe('findDuplicateTransaction (Tier-B late-arrival dedup)', () => {
  it('matches exact clientTag idempotently regardless of time window', () => {
    const hit = findDuplicateTransaction(
      {
        stagedId: 'st-1',
        occurredAt: BASE_TIME,
        amountCents: 3500,
        currency: 'CNY',
        direction: 'expense',
        channelGroup: 'bank_sms',
        sourcePackage: 'com.android.mms',
      },
      [
        {
          id: 'tx-1',
          type: 'expense',
          amount: 3500,
          currency: 'CNY',
          date: BASE_TIME + 900_000,
          clientTag: 'capture:st-1',
          note: '星巴克',
        },
      ],
    );
    expect(hit).toEqual({ transactionId: 'tx-1', reason: 'exact_client_tag' });
  });

  it('auto-merges late complementary channel arriving within ±120s with exact (type, amount, currency)', () => {
    const hit = findDuplicateTransaction(
      {
        stagedId: 'st-cmb',
        occurredAt: BASE_TIME + 45_000,
        amountCents: 3500,
        currency: 'CNY',
        direction: 'expense',
        channelGroup: 'bank_sms',
        sourcePackage: 'com.android.mms',
      },
      [
        {
          id: 'tx-wx',
          type: 'expense',
          amount: 3500,
          currency: 'CNY',
          date: BASE_TIME,
          clientTag: 'capture:st-wx',
          note: '星巴克',
        },
      ],
    );
    expect(hit).toEqual({ transactionId: 'tx-wx', reason: 'window_match' });
  });

  it('does not merge outside the 120s window or across different currency/amount/type', () => {
    const event = {
      stagedId: 'st-2',
      occurredAt: BASE_TIME,
      amountCents: 3500,
      currency: 'CNY',
      direction: 'expense' as const,
      channelGroup: 'bank_sms',
      sourcePackage: 'com.android.mms',
    };
    expect(
      findDuplicateTransaction(event, [
        {
          id: 'tx-old',
          type: 'expense',
          amount: 3500,
          currency: 'CNY',
          date: BASE_TIME - 125_000,
          clientTag: 'capture:st-0',
          note: '星巴克',
        },
        {
          id: 'tx-usd',
          type: 'expense',
          amount: 3500,
          currency: 'USD',
          date: BASE_TIME,
          clientTag: 'capture:st-u',
          note: 'Starbucks',
        },
        {
          id: 'tx-inc',
          type: 'income',
          amount: 3500,
          currency: 'CNY',
          date: BASE_TIME,
          clientTag: 'capture:st-i',
          note: 'Refund',
        },
      ]),
    ).toBeNull();
  });

  it('does not auto-merge WeChat self-fund payment against a non-capture manual transaction', () => {
    const hit = findDuplicateTransaction(
      {
        stagedId: 'st-wx-bal',
        occurredAt: BASE_TIME,
        amountCents: 3500,
        currency: 'CNY',
        direction: 'expense',
        channelGroup: 'wallet_app',
        sourcePackage: 'com.tencent.mm',
        walletHint: '微信零钱',
      },
      [
        {
          id: 'tx-manual',
          type: 'expense',
          amount: 3500,
          currency: 'CNY',
          date: BASE_TIME + 1_000,
          clientTag: null,
          note: '手动记账',
        },
      ],
    );
    expect(hit).toBeNull();
  });
});
