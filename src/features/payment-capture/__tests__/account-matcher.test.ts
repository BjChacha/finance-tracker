import { matchCaptureAccount } from '../account-matcher';

const ACCOUNTS = [
  { id: 'acc-cmb', name: '招商银行信用卡 8848', type: 'credit_card' as const, currency: 'CNY', archived: 0 },
  { id: 'acc-icbc', name: '工商银行储蓄卡', type: 'bank' as const, currency: 'CNY', archived: 0 },
  { id: 'acc-wx', name: '微信零钱', type: 'digital_wallet' as const, currency: 'CNY', archived: 0 },
  { id: 'acc-huabei', name: '花呗', type: 'online_credit' as const, currency: 'CNY', archived: 0 },
  { id: 'acc-old', name: '旧招行 8848', type: 'credit_card' as const, currency: 'CNY', archived: 1 },
];

describe('matchCaptureAccount', () => {
  it('prefers explicit institution-scoped card_last4 mapping over generic and name matching', () => {
    const res = matchCaptureAccount(
      { institution: '招商银行', cardLast4: '8848' },
      ACCOUNTS,
      [
        { matchKind: 'card_last4', institution: '', matchKey: '8848', accountId: 'acc-icbc' },
        { matchKind: 'card_last4', institution: '招商银行', matchKey: '8848', accountId: 'acc-cmb' },
      ],
    );
    expect(res).toEqual({ matchedAccountId: 'acc-cmb', tier: 'mapping', needsAccount: false });
  });

  it('supports generic card_last4, wallet_hint, and institution mappings', () => {
    expect(
      matchCaptureAccount(
        { institution: '平安银行', cardLast4: '1122' },
        ACCOUNTS,
        [{ matchKind: 'card_last4', institution: '', matchKey: '1122', accountId: 'acc-icbc' }],
      ),
    ).toEqual({ matchedAccountId: 'acc-icbc', tier: 'mapping', needsAccount: false });

    expect(
      matchCaptureAccount(
        { walletHint: '花呗' },
        ACCOUNTS,
        [{ matchKind: 'wallet_hint', institution: '', matchKey: '花呗', accountId: 'acc-huabei' }],
      ),
    ).toEqual({ matchedAccountId: 'acc-huabei', tier: 'mapping', needsAccount: false });

    expect(
      matchCaptureAccount(
        { institution: '工商银行' },
        ACCOUNTS,
        [{ matchKind: 'institution', institution: '', matchKey: '工商银行', accountId: 'acc-icbc' }],
      ),
    ).toEqual({ matchedAccountId: 'acc-icbc', tier: 'mapping', needsAccount: false });
  });

  it('matches unique cardLast4 in active account names while ignoring archived accounts', () => {
    expect(
      matchCaptureAccount({ institution: '招商银行', cardLast4: '8848' }, ACCOUNTS, []),
    ).toEqual({ matchedAccountId: 'acc-cmb', tier: 'card_last4', needsAccount: false });
  });

  it('returns unmatched when cardLast4 collides across two active accounts', () => {
    const dup = [
      ...ACCOUNTS,
      { id: 'acc-cmb-2', name: '招商双币 8848', type: 'credit_card' as const, currency: 'USD', archived: 0 },
    ];
    expect(matchCaptureAccount({ cardLast4: '8848' }, dup, [])).toEqual({
      matchedAccountId: null,
      tier: 'unmatched',
      needsAccount: true,
    });
  });

  it('matches unambiguous wallet aliases using accountMentions', () => {
    expect(matchCaptureAccount({ walletHint: '微信零钱' }, ACCOUNTS, [])).toEqual({
      matchedAccountId: 'acc-wx',
      tier: 'wallet_alias',
      needsAccount: false,
    });
    expect(matchCaptureAccount({ walletHint: '花呗' }, ACCOUNTS, [])).toEqual({
      matchedAccountId: 'acc-huabei',
      tier: 'wallet_alias',
      needsAccount: false,
    });
  });

  it('falls back to unmatched when no account signals apply', () => {
    expect(matchCaptureAccount({ institution: '未知银行', cardLast4: '0000' }, ACCOUNTS, [])).toEqual({
      matchedAccountId: null,
      tier: 'unmatched',
      needsAccount: true,
    });
  });
});
