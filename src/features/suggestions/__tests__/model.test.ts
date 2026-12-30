import {
  AUTO_SELECT_MIN_SCORE,
  BASELINE_VERSION,
  buildBaseline,
  CANDIDATE_MIN_SCORE,
  MAX_AMOUNTS_PER_TARGET,
  orderByScore,
  pickAutoSelect,
  pickAutoSelectId,
  pickAutoSelectTransferPair,
  scoreAccounts,
  scoreCategories,
  scoreTransferPairs,
  shouldRebuild,
  transferDestinationScores,
  transferSourceScores,
  type Baseline,
  type BaselineRow,
  type StoredBaseline,
} from '../model';

const TODAY = '2026-07-12';

function row(
  type: 'expense' | 'income' | 'transfer',
  categoryId: string | null,
  amount: number,
  dateKey: string,
  accountId = 'default-account',
  date = new Date(`${dateKey}T12:00:00`),
  currency = 'CNY',
  toAccountId: string | null = null,
): BaselineRow {
  return {
    type,
    categoryId,
    accountId,
    toAccountId,
    amount,
    currency,
    dateKey,
    date: date.getTime(),
  };
}

describe('buildBaseline', () => {
  it('空输入返回空基线且带版本号', () => {
    const b = buildBaseline([]);
    expect(b.v).toBe(BASELINE_VERSION);
    expect(b.entries.expense).toEqual([]);
    expect(b.entries.income).toEqual([]);
    expect(b.entries.transfer).toEqual([]);
    expect(b.identityEntries).toEqual([]);
    expect(b.accountEntries.expense).toEqual([]);
  });

  it('按 type 与分类聚合,金额去重计数,lastDateKey 取最近', () => {
    const b = buildBaseline([
      row('expense', 'coffee', 1500, '2026-06-01'),
      row('expense', 'coffee', 1500, '2026-06-05'),
      row('expense', 'coffee', 2000, '2026-06-03'),
      row('income', 'salary', 500000, '2026-06-10'),
    ]);
    expect(b.entries.expense).toHaveLength(1);
    expect(b.entries.income).toHaveLength(1);

    const coffee = b.entries.expense[0];
    expect(coffee.categoryId).toBe('coffee');
    expect(coffee.count).toBe(3);
    const amount1500 = coffee.amounts.find((a) => a.cents === 1500);
    expect(amount1500).toMatchObject({ count: 2, lastDateKey: '2026-06-05' });
    expect(coffee.amounts.find((a) => a.cents === 2000)).toMatchObject({
      count: 1,
      lastDateKey: '2026-06-03',
    });
  });

  it('每分类金额表按 count 降序、lastDateKey 降序截断到上限', () => {
    const rows: BaselineRow[] = [];
    // cents=100 出现 2 次(应排第一);其余 41 个金额各 1 次,其中 cents=4200 日期最旧(应被截掉)
    rows.push(row('expense', 'shop', 100, '2026-06-01'));
    rows.push(row('expense', 'shop', 100, '2026-06-02'));
    for (let i = 1; i <= 40; i++) {
      rows.push(row('expense', 'shop', 100 + i * 100, '2026-06-10'));
    }
    rows.push(row('expense', 'shop', 4200, '2026-05-01'));

    const entry = buildBaseline(rows).entries.expense[0];
    expect(entry.amounts).toHaveLength(MAX_AMOUNTS_PER_TARGET);
    expect(entry.amounts[0]).toMatchObject({ cents: 100, count: 2 });
    expect(entry.amounts.some((a) => a.cents === 4200)).toBe(false);
    expect(entry.count).toBe(43); // 截断只影响金额表,总笔数保留
  });

  it('builds account entries and keeps transfer pairs directional', () => {
    const baseline = buildBaseline([
      row('expense', 'coffee', 1500, '2026-07-10', 'wallet'),
      row('income', 'salary', 500000, '2026-07-10', 'bank'),
      row('transfer', null, 3000, '2026-07-11', 'wallet', undefined, undefined, 'bank'),
      row('transfer', null, 3000, '2026-07-11', 'bank', undefined, undefined, 'wallet'),
    ]);

    expect(baseline.accountEntries.expense[0]).toMatchObject({ accountId: 'wallet', count: 1 });
    expect(baseline.accountEntries.income[0]).toMatchObject({ accountId: 'bank', count: 1 });
    expect(baseline.transferPairs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: 'wallet', toAccountId: 'bank' }),
        expect.objectContaining({ accountId: 'bank', toAccountId: 'wallet' }),
      ]),
    );
  });
});

describe('baseline v4: 时间/币种/身份组', () => {
  it('按 date 的本地小时/星期与币种计数,条目级 lastDateKey 取最大', () => {
    const d1 = new Date(2026, 6, 11, 12); // 2026-07-11 12:00 本地
    const d2 = new Date(2026, 6, 10, 12);
    const d3 = new Date(2026, 6, 9, 8);
    const b = buildBaseline([
      row('expense', 'coffee', 1500, '2026-07-11', 'wallet', d1, 'CNY'),
      row('expense', 'coffee', 2000, '2026-07-10', 'wallet', d2, 'CNY'),
      row('expense', 'coffee', 2500, '2026-07-09', 'wallet', d3, 'PEN'),
    ]);

    const entry = b.entries.expense[0];
    expect(entry.count).toBe(3);
    expect(entry.lastDateKey).toBe('2026-07-11');
    expect(entry.hours).toHaveLength(24);
    expect(entry.hours[12]).toBe(2);
    expect(entry.hours[8]).toBe(1);
    expect(entry.weekdays).toHaveLength(7);
    expect(entry.weekdays[d1.getDay()]).toBe(1);
    expect(entry.weekdays[d2.getDay()]).toBe(1);
    expect(entry.weekdays[d3.getDay()]).toBe(1);
    expect(entry.weekdays.reduce((a, b) => a + b, 0)).toBe(3);
    expect(entry.currencies).toEqual({ CNY: 2, PEN: 1 });
  });

  it('hours 与 weekdays 用 0 填充且交易日为 0 时默认 24/7 长度', () => {
    const b = buildBaseline([row('expense', 'coffee', 1500, '2026-07-11')]);
    const entry = b.entries.expense[0];
    expect(entry.hours).toEqual(expect.arrayContaining(new Array(24).fill(0)));
    expect(entry.hours.filter((n) => n > 0)).toHaveLength(1);
    expect(entry.weekdays).toEqual(expect.arrayContaining(new Array(7).fill(0)));
    expect(entry.weekdays.filter((n) => n > 0)).toHaveLength(1);
  });

  it('identityEntries: expense/income 按 type+分类+账户聚合,transfer 额外含 toAccountId', () => {
    const b = buildBaseline([
      row('expense', 'coffee', 1500, '2026-07-11', 'wallet', new Date(2026, 6, 11, 12), 'CNY'),
      row('expense', 'coffee', 1500, '2026-07-10', 'wallet', new Date(2026, 6, 10, 12), 'CNY'),
      row('expense', 'coffee', 3000, '2026-07-11', 'bank', new Date(2026, 6, 11, 12), 'CNY'),
      row('income', 'salary', 500000, '2026-07-11', 'bank', new Date(2026, 6, 11, 12), 'CNY'),
      row('transfer', 'bill', 50000, '2026-07-11', 'bank', new Date(2026, 6, 11, 12), 'CNY', 'credit'),
      row('transfer', 'bill', 50000, '2026-07-11', 'bank', new Date(2026, 6, 11, 12), 'CNY', 'wallet'),
    ]);

    expect(b.identityEntries).toHaveLength(5);
    expect(b.identityEntries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'expense',
          categoryId: 'coffee',
          accountId: 'wallet',
          toAccountId: null,
          count: 2,
          lastDateKey: '2026-07-11',
        }),
        expect.objectContaining({
          type: 'expense',
          categoryId: 'coffee',
          accountId: 'bank',
          toAccountId: null,
          count: 1,
        }),
        expect.objectContaining({
          type: 'income',
          categoryId: 'salary',
          accountId: 'bank',
          toAccountId: null,
          count: 1,
        }),
        expect.objectContaining({
          type: 'transfer',
          categoryId: 'bill',
          accountId: 'bank',
          toAccountId: 'credit',
          count: 1,
        }),
        expect.objectContaining({
          type: 'transfer',
          categoryId: 'bill',
          accountId: 'bank',
          toAccountId: 'wallet',
          count: 1,
        }),
      ]),
    );

    const coffeeWallet = b.identityEntries.find(
      (e) => e.type === 'expense' && e.accountId === 'wallet',
    )!;
    expect(coffeeWallet.hours[12]).toBe(2);
    expect(coffeeWallet.currencies).toEqual({ CNY: 2 });
    expect(coffeeWallet.amounts).toEqual(
      expect.arrayContaining([expect.objectContaining({ cents: 1500, count: 2 })]),
    );
  });

  it('identityEntries 示例:单行 expense 身份组字段与 hours[12]', () => {
    const b = buildBaseline([
      row('expense', 'coffee', 1500, '2026-07-11', 'wallet', new Date(2026, 6, 11, 12), 'CNY'),
    ]);
    expect(b.identityEntries[0]).toMatchObject({
      type: 'expense',
      categoryId: 'coffee',
      accountId: 'wallet',
      toAccountId: null,
      count: 1,
      hours: expect.arrayContaining([0]),
      weekdays: expect.arrayContaining([0]),
      currencies: { CNY: 1 },
      lastDateKey: '2026-07-11',
    });
    expect(b.identityEntries[0].hours[12]).toBe(1);
    expect(b.identityEntries[0].weekdays[new Date(2026, 6, 11, 12).getDay()]).toBe(1);
  });

  it('categoryId === null 的行不进入 identityEntries', () => {
    const b = buildBaseline([
      row('transfer', null, 3000, '2026-07-11', 'wallet', new Date(2026, 6, 11, 12), 'CNY', 'bank'),
      row('expense', null, 1000, '2026-07-11', 'wallet', new Date(2026, 6, 11, 12), 'CNY'),
    ]);
    expect(b.identityEntries).toEqual([]);
  });

  it('账号/分类等其它目标条目同样扩展时间/币种统计', () => {
    const b = buildBaseline([
      row('expense', 'coffee', 1500, '2026-07-11', 'wallet', new Date(2026, 6, 11, 12), 'PEN'),
    ]);
    expect(b.accountEntries.expense[0]).toMatchObject({
      accountId: 'wallet',
      count: 1,
      lastDateKey: '2026-07-11',
    });
    expect(b.accountEntries.expense[0].hours[12]).toBe(1);
    expect(b.accountEntries.expense[0].currencies).toEqual({ PEN: 1 });
  });
});

describe('scoreCategories', () => {
  it('精确命中 > 相近金额;远离金额被候选门槛过滤', () => {
    const b = buildBaseline([
      row('expense', 'exact', 1500, '2026-07-11'),
      row('expense', 'near', 1650, '2026-07-11'), // +10%
      row('expense', 'far', 3000, '2026-07-11'), // 2 倍
    ]);
    const scores = scoreCategories(b, 'expense', 1500, TODAY);
    const exact = scores.get('exact')!;
    const near = scores.get('near')!;
    expect(exact).toBeGreaterThan(near);
    expect(near).toBeGreaterThanOrEqual(CANDIDATE_MIN_SCORE);
    expect(scores.has('far')).toBe(false);
  });

  it('同金额同日期下,频次高的分类得分更高', () => {
    const rows: BaselineRow[] = [];
    for (let i = 0; i < 5; i++) rows.push(row('expense', 'often', 2000, '2026-07-10'));
    rows.push(row('expense', 'once', 2000, '2026-07-10'));
    const scores = scoreCategories(buildBaseline(rows), 'expense', 2000, TODAY);
    expect(scores.get('often')!).toBeGreaterThan(scores.get('once')!);
  });

  it('近期衰减:45 天半衰期,今天得分约为 45 天前的 2 倍', () => {
    const b = buildBaseline([
      row('expense', 'fresh', 1000, '2026-07-12'), // 0 天前
      row('expense', 'stale', 1000, '2026-05-28'), // 45 天前
    ]);
    const scores = scoreCategories(b, 'expense', 1000, TODAY);
    expect(scores.get('fresh')! / scores.get('stale')!).toBeCloseTo(2, 5);
  });

  it('expense 与 income 相互隔离', () => {
    const b = buildBaseline([
      row('income', 'salary', 1500, '2026-07-11'),
      row('expense', 'coffee', 1500, '2026-07-11'),
    ]);
    const expenseScores = scoreCategories(b, 'expense', 1500, TODAY);
    expect(expenseScores.has('salary')).toBe(false);
    expect(expenseScores.has('coffee')).toBe(true);
    const incomeScores = scoreCategories(b, 'income', 1500, TODAY);
    expect(incomeScores.has('salary')).toBe(true);
    expect(incomeScores.has('coffee')).toBe(false);
  });

  it('金额非正数返回空结果', () => {
    const b = buildBaseline([row('expense', 'coffee', 1500, '2026-07-11')]);
    expect(scoreCategories(b, 'expense', 0, TODAY).size).toBe(0);
    expect(scoreCategories(b, 'expense', -100, TODAY).size).toBe(0);
  });

  it('转账分类使用同一金额与新近度评分，且不影响账户对', () => {
    const baseline = buildBaseline([
      row('transfer', 'bill-repayment', 50000, '2026-07-11', 'bank', undefined, undefined, 'credit-card'),
    ]);

    expect(scoreCategories(baseline, 'transfer', 50000, TODAY).get('bill-repayment')).toBeGreaterThanOrEqual(
      AUTO_SELECT_MIN_SCORE,
    );
    expect(scoreTransferPairs(baseline, 50000, TODAY)[0]).toMatchObject({
      accountId: 'bank',
      toAccountId: 'credit-card',
    });
  });
});

describe('account suggestions', () => {
  const baseline = buildBaseline([
    row('expense', 'coffee', 1500, '2026-07-11', 'wallet'),
    row('expense', 'coffee', 3000, '2026-07-11', 'bank'),
    row('transfer', null, 5000, '2026-07-11', 'wallet', undefined, undefined, 'bank'),
    row('transfer', null, 9000, '2026-07-11', 'bank', undefined, undefined, 'wallet'),
  ]);

  it('scores single accounts with the shared amount kernel', () => {
    const scores = scoreAccounts(baseline, 'expense', 1500, TODAY);
    expect(scores.get('wallet')).toBeGreaterThanOrEqual(AUTO_SELECT_MIN_SCORE);
    expect(scores.has('bank')).toBe(false);
  });

  it('scores and orders transfer sources and destinations by directed pair', () => {
    const pairs = scoreTransferPairs(baseline, 5000, TODAY);
    expect(pairs[0]).toMatchObject({ accountId: 'wallet', toAccountId: 'bank' });
    expect(transferSourceScores(pairs).get('wallet')).toBe(pairs[0].score);
    expect(transferDestinationScores(pairs, 'wallet').get('bank')).toBe(pairs[0].score);
    expect(transferDestinationScores(pairs, 'bank').has('wallet')).toBe(false);
  });

  it('stably orders accounts and auto-selects only valid targets above threshold', () => {
    const accounts = [{ id: 'cash' }, { id: 'wallet' }, { id: 'bank' }];
    const scores = new Map([
      ['bank', 1],
      ['wallet', 2],
    ]);
    expect(orderByScore(accounts, scores).map(({ id }) => id)).toEqual([
      'wallet',
      'bank',
      'cash',
    ]);
    expect(pickAutoSelectId(accounts, scores)).toBe('wallet');

    const pairs = scoreTransferPairs(baseline, 5000, TODAY);
    expect(pickAutoSelectTransferPair(pairs, new Set(['wallet', 'bank']))).toMatchObject({
      accountId: 'wallet',
      toAccountId: 'bank',
    });
    expect(pickAutoSelectTransferPair(pairs, new Set(['wallet']))).toBeNull();
  });
});

/** 最小结构的分类树 fixture(结构兼容 CategoryNode) */
function node(id: string, children: { id: string }[] = []) {
  return { id, children };
}

describe('pickAutoSelect', () => {
  const tree = [node('p1'), node('p2', [node('c21'), node('c22')]), node('p3')];

  it('最高分低于自动预选门槛时返回 null', () => {
    const scores = new Map([['p1', AUTO_SELECT_MIN_SCORE - 0.01]]);
    expect(pickAutoSelect(tree, scores)).toBeNull();
    expect(pickAutoSelect(tree, new Map())).toBeNull();
  });

  it('命中子分类:返回子分类 id 与其父 id 供展开', () => {
    const scores = new Map([
      ['p1', 0.5],
      ['c22', 3],
    ]);
    expect(pickAutoSelect(tree, scores)).toEqual({ categoryId: 'c22', expandParentId: 'p2' });
  });

  it('命中有子分类的父分类:expandParentId 为自身;无子分类则为 null', () => {
    expect(pickAutoSelect(tree, new Map([['p2', 1]]))).toEqual({
      categoryId: 'p2',
      expandParentId: 'p2',
    });
    expect(pickAutoSelect(tree, new Map([['p1', 1]]))).toEqual({
      categoryId: 'p1',
      expandParentId: null,
    });
  });

  it('scores 中已不在树里的 id(删除/归档)被跳过,取树内次高分', () => {
    const scores = new Map([
      ['ghost', 9],
      ['p1', 1],
    ]);
    expect(pickAutoSelect(tree, scores)).toEqual({ categoryId: 'p1', expandParentId: null });
  });
});

describe('shouldRebuild', () => {
  const baseline: Baseline = {
    v: BASELINE_VERSION,
    entries: { expense: [], income: [], transfer: [] },
    accountEntries: { expense: [], income: [] },
    transferPairs: [],
    identityEntries: [],
  };
  const stored: StoredBaseline = {
    baseline,
    meta: { builtAt: 1000, txCount: 10, maxUpdatedAt: 99 },
  };

  it('无存储或版本不符时需要重建', () => {
    expect(shouldRebuild(null, { count: 10, maxUpdatedAt: 99 })).toBe(true);
    const oldVersion: StoredBaseline = { ...stored, baseline: { ...baseline, v: 0 as never } };
    expect(shouldRebuild(oldVersion, { count: 10, maxUpdatedAt: 99 })).toBe(true);
  });

  it('v: 3 的旧基线(无 identityEntries/时间币种统计)需要重建', () => {
    const v3Baseline = {
      v: 3,
      entries: baseline.entries,
      accountEntries: baseline.accountEntries,
      transferPairs: baseline.transferPairs,
    } as unknown as Baseline;
    const v3Stored: StoredBaseline = { ...stored, baseline: v3Baseline };
    expect(shouldRebuild(v3Stored, { count: 10, maxUpdatedAt: 99 })).toBe(true);
    expect(BASELINE_VERSION).toBe(4);
  });

  it('交易签名(笔数或最后更新时间)变化时需要重建', () => {
    expect(shouldRebuild(stored, { count: 11, maxUpdatedAt: 99 })).toBe(true);
    expect(shouldRebuild(stored, { count: 10, maxUpdatedAt: 100 })).toBe(true);
  });

  it('版本与签名完全一致时无需重建', () => {
    expect(shouldRebuild(stored, { count: 10, maxUpdatedAt: 99 })).toBe(false);
  });
});
