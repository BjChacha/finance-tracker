import {
  BASELINE_VERSION,
  MAX_TARGETS_PER_NOTE_TOKEN,
  NOTE_SIGNAL_WEIGHT,
  buildBaseline,
  pickAutoSelect,
  recommendTransaction,
  type BaselineRow,
  type TransactionSuggestionInput,
} from '../model';
import { MAX_NOTE_TOKENS } from '../note-tokens';

const TODAY = '2026-07-12';

function row(
  partial: Partial<BaselineRow> &
    Pick<BaselineRow, 'type' | 'categoryId' | 'accountId' | 'amount' | 'dateKey'>,
): BaselineRow {
  return {
    toAccountId: null,
    currency: 'CNY',
    date: Date.parse(`${partial.dateKey}T12:00:00`),
    ...partial,
  };
}

function input(partial: Partial<TransactionSuggestionInput> = {}): TransactionSuggestionInput {
  return {
    type: 'expense',
    amountBaseCents: 25000,
    currency: 'CNY',
    today: TODAY,
    hour: 12,
    weekday: 0,
    ...partial,
  };
}

/**
 * 共用基线：
 * - dining / alipay：3 笔金额 1000 元（与输入 250 元相差极远，统计证据 ≈ 0），最近 2026-07-11
 * - drinks / wechat：3 笔金额 10 元（统计证据 ≈ 0），备注「瑞幸咖啡」，最近 2026-07-05
 * 无备注时只能走最近兜底（dining）；输入「瑞幸咖啡」时备注信号应即时选出 drinks / wechat。
 */
function merchantBaseline() {
  const rows: BaselineRow[] = [];
  for (const dateKey of ['2026-07-09', '2026-07-10', '2026-07-11']) {
    rows.push(
      row({
        type: 'expense',
        categoryId: 'dining',
        accountId: 'alipay',
        amount: 100000,
        dateKey,
        note: '午饭',
      }),
    );
  }
  for (const dateKey of ['2026-07-03', '2026-07-04', '2026-07-05']) {
    rows.push(
      row({
        type: 'expense',
        categoryId: 'drinks',
        accountId: 'wechat',
        amount: 1000,
        dateKey,
        note: '瑞幸咖啡',
      }),
    );
  }
  return buildBaseline(rows);
}

function makeWord(index: number): string {
  return (
    String.fromCharCode(97 + Math.floor(index / 676)) +
    String.fromCharCode(97 + (Math.floor(index / 26) % 26)) +
    String.fromCharCode(97 + (index % 26))
  );
}

describe('buildBaseline note token index (v5)', () => {
  it('空基线带版本 5 且 noteTokenEntries 为空数组', () => {
    const baseline = buildBaseline([]);
    expect(baseline.v).toBe(BASELINE_VERSION);
    expect(BASELINE_VERSION).toBe(5);
    expect(baseline.noteTokenEntries).toEqual([]);
  });

  it('聚合 token 的出现次数、最近日期、类型/分类/账户分布', () => {
    const baseline = buildBaseline([
      row({
        type: 'expense',
        categoryId: 'drinks',
        accountId: 'wechat',
        amount: 1800,
        dateKey: '2026-07-01',
        note: '瑞幸咖啡 拿铁',
      }),
      row({
        type: 'expense',
        categoryId: 'drinks',
        accountId: 'wechat',
        amount: 1800,
        dateKey: '2026-07-05',
        note: '瑞幸咖啡 拿铁',
      }),
      row({
        type: 'expense',
        categoryId: 'groceries',
        accountId: 'card',
        amount: 20000,
        dateKey: '2026-07-10',
        note: '山姆会员店',
      }),
      row({
        type: 'expense',
        categoryId: 'groceries',
        accountId: 'card',
        amount: 20000,
        dateKey: '2026-07-11',
        note: '',
      }),
    ]);

    const luckin = baseline.noteTokenEntries.find((entry) => entry.token === '瑞幸咖啡');
    expect(luckin).toEqual({
      token: '瑞幸咖啡',
      count: 2,
      lastDateKey: '2026-07-05',
      types: { expense: 2, income: 0, transfer: 0 },
      categories: [{ type: 'expense', categoryId: 'drinks', count: 2 }],
      accounts: [{ type: 'expense', accountId: 'wechat', count: 2 }],
    });

    const sam = baseline.noteTokenEntries.find((entry) => entry.token === '山姆会员店');
    expect(sam).toEqual({
      token: '山姆会员店',
      count: 1,
      lastDateKey: '2026-07-10',
      types: { expense: 1, income: 0, transfer: 0 },
      categories: [{ type: 'expense', categoryId: 'groceries', count: 1 }],
      accounts: [{ type: 'expense', accountId: 'card', count: 1 }],
    });

    // 按出现次数降序：出现 2 次的 token 排在 1 次之前
    expect(baseline.noteTokenEntries[0]?.count).toBe(2);
  });

  it('转账交易计入类型与分类分布，但不进入账户分布', () => {
    const baseline = buildBaseline([
      row({
        type: 'transfer',
        categoryId: 'transfer-cat',
        accountId: 'a1',
        toAccountId: 'a2',
        amount: 10000,
        dateKey: '2026-07-01',
        note: '转账给张三',
      }),
    ]);
    const entry = baseline.noteTokenEntries.find((item) => item.token === '张三');
    expect(entry).toBeDefined();
    expect(entry?.types).toEqual({ expense: 0, income: 0, transfer: 1 });
    expect(entry?.categories).toEqual([
      { type: 'transfer', categoryId: 'transfer-cat', count: 1 },
    ]);
    expect(entry?.accounts).toEqual([]);
    // 「转账」是停用词
    expect(baseline.noteTokenEntries.some((item) => item.token === '转账')).toBe(false);
  });

  it('每个 token 最多保留 8 个分类与 8 个账户', () => {
    const rows: BaselineRow[] = [];
    for (let i = 0; i < 10; i += 1) {
      rows.push(
        row({
          type: 'expense',
          categoryId: `c${i}`,
          accountId: `a${i}`,
          amount: 1000,
          dateKey: '2026-07-01',
          note: '咖啡',
        }),
      );
    }
    const entry = buildBaseline(rows).noteTokenEntries.find((item) => item.token === '咖啡');
    expect(entry?.count).toBe(10);
    expect(entry?.categories).toHaveLength(MAX_TARGETS_PER_NOTE_TOKEN);
    expect(entry?.accounts).toHaveLength(MAX_TARGETS_PER_NOTE_TOKEN);
  });

  it('倒排索引按频次截断到 top 600 个 token', () => {
    const rows: BaselineRow[] = [];
    for (let i = 0; i < 605; i += 1) {
      rows.push(
        row({
          type: 'expense',
          categoryId: 'c1',
          accountId: 'a1',
          amount: 1000,
          dateKey: '2026-07-01',
          note: makeWord(i),
        }),
      );
    }
    // 额外重复两次首个 token（'aaa'），确保高频 token 优先保留
    rows.push(
      row({
        type: 'expense',
        categoryId: 'c1',
        accountId: 'a1',
        amount: 1000,
        dateKey: '2026-07-02',
        note: 'aaa',
      }),
    );
    rows.push(
      row({
        type: 'expense',
        categoryId: 'c1',
        accountId: 'a1',
        amount: 1000,
        dateKey: '2026-07-03',
        note: 'aaa',
      }),
    );

    const entries = buildBaseline(rows).noteTokenEntries;
    expect(entries).toHaveLength(MAX_NOTE_TOKENS);
    expect(entries[0]).toMatchObject({ token: 'aaa', count: 3 });
    expect(entries.some((entry) => entry.token === makeWord(604))).toBe(false);
  });
});

describe('recommendTransaction note signals', () => {
  it('无备注时回退最近兜底分类（dining / alipay，来源 recent）', () => {
    const suggestion = recommendTransaction(merchantBaseline(), input());
    expect(suggestion.categoryId).toBe('dining');
    expect(suggestion.categorySource).toBe('recent');
    expect(suggestion.accountId).toBe('alipay');
    expect(suggestion.accountSource).toBe('recent');
  });

  it('输入已知商户备注即时提升分类与账户，无需任何显式规则', () => {
    const suggestion = recommendTransaction(
      merchantBaseline(),
      input({ note: '瑞幸咖啡' }),
    );
    expect(suggestion.type).toBe('expense');
    expect(suggestion.categoryId).toBe('drinks');
    expect(suggestion.categorySource).toBe('statistics');
    expect(suggestion.accountId).toBe('wechat');
    expect(suggestion.accountSource).toBe('statistics');
    expect(suggestion.categoryScores.get('drinks')).toBe(1);
  });

  it('备注匹配忽略大小写、数字与首尾空白', () => {
    const rows: BaselineRow[] = [];
    for (const dateKey of ['2026-07-03', '2026-07-04', '2026-07-05']) {
      rows.push(
        row({
          type: 'expense',
          categoryId: 'cafe',
          accountId: 'card',
          amount: 3000,
          dateKey,
          note: 'Starbucks Coffee',
        }),
      );
    }
    for (const dateKey of ['2026-07-09', '2026-07-10', '2026-07-11']) {
      rows.push(
        row({
          type: 'expense',
          categoryId: 'dining',
          accountId: 'cash',
          amount: 100000,
          dateKey,
          note: '午饭',
        }),
      );
    }
    const baseline = buildBaseline(rows);
    const suggestion = recommendTransaction(
      baseline,
      input({ note: '  STARBUCKS COFFEE #42  ' }),
    );
    expect(suggestion.categoryId).toBe('cafe');
    expect(suggestion.categorySource).toBe('statistics');
    expect(suggestion.accountId).toBe('card');
  });

  it('type 未定时也能凭备注信号推断交易类型', () => {
    const suggestion = recommendTransaction(
      merchantBaseline(),
      input({ type: null, note: '瑞幸咖啡' }),
    );
    expect(suggestion.type).toBe('expense');
    expect(suggestion.typeSource).toBe('statistics');
    expect(suggestion.categoryId).toBe('drinks');
    expect(suggestion.accountId).toBe('wechat');

    // 无备注时类型与分类都只能靠最近兜底
    const fallback = recommendTransaction(merchantBaseline(), input({ type: null }));
    expect(fallback.categorySource).toBe('recent');
    expect(fallback.categoryId).toBe('dining');
  });

  it('noteSignalWeight 可覆盖备注信号强度', () => {
    const baseline = merchantBaseline();
    const zero = recommendTransaction(
      baseline,
      input({ note: '瑞幸咖啡', noteSignalWeight: 0 }),
    );
    expect(zero.categoryId).toBe('dining');
    expect(zero.categorySource).toBe('recent');

    // 0.2 < 默认阈值 0.35：加分不足以自动选中
    const weak = recommendTransaction(
      baseline,
      input({ note: '瑞幸咖啡', noteSignalWeight: 0.2 }),
    );
    expect(weak.categoryId).toBe('dining');
    expect(weak.categorySource).toBe('recent');

    // 1.5 足够强：即时命中
    const strong = recommendTransaction(
      baseline,
      input({ note: '瑞幸咖啡', noteSignalWeight: 1.5 }),
    );
    expect(strong.categoryId).toBe('drinks');
    expect(strong.categorySource).toBe('statistics');
    expect(NOTE_SIGNAL_WEIGHT).toBe(0.9);
  });

  it('校准阈值参与自动选中并把结果带出（忽略非法范围）', () => {
    const baseline = merchantBaseline();
    const opts = { note: '瑞幸咖啡', noteSignalWeight: 0.4 };

    // drinks 原始分 ≈ 0.45：默认阈值 0.35 选中
    const normal = recommendTransaction(baseline, input(opts));
    expect(normal.categoryId).toBe('drinks');
    expect(normal.categorySource).toBe('statistics');
    expect(normal.autoSelectMinScore).toBe(0.35);

    // 阈值提高到 0.5：0.45 不够自动选中，回退最近兜底
    const strict = recommendTransaction(
      baseline,
      input({ ...opts, calibration: { autoSelectMinScore: 0.5, correctionWeights: {} } }),
    );
    expect(strict.categoryId).toBe('dining');
    expect(strict.categorySource).toBe('recent');
    expect(strict.autoSelectMinScore).toBe(0.5);

    // 越界阈值被夹到 [0.25, 0.55]
    const over = recommendTransaction(
      baseline,
      input({ ...opts, calibration: { autoSelectMinScore: 0.99, correctionWeights: {} } }),
    );
    expect(over.autoSelectMinScore).toBe(0.55);
    expect(over.categoryId).toBe('dining');

    const under = recommendTransaction(
      baseline,
      input({ ...opts, calibration: { autoSelectMinScore: 0.01, correctionWeights: {} } }),
    );
    expect(under.autoSelectMinScore).toBe(0.25);
    expect(under.categoryId).toBe('drinks');
  });

  it('纠偏权重对重复被拒绝的 (token|amountBucket -> categoryId) 施加温和惩罚/加成', () => {
    // 150 天前的 250 元支出：单条原始统计分 ≈ 0.446（默认阈值 0.35 可选中）
    const baseline = buildBaseline([
      row({
        type: 'expense',
        categoryId: 'dining',
        accountId: 'alipay',
        amount: 25000,
        dateKey: '2026-02-12',
      }),
    ]);
    const baseInput = { note: 'testnote', amountBaseCents: 25000 };

    const normal = recommendTransaction(baseline, input(baseInput));
    expect(normal.autoSelectMinScore).toBe(0.35);
    expect(normal.categoryId).toBe('dining');
    expect(normal.categorySource).toBe('statistics');

    // 惩罚 0.55：0.446 * 0.55 ≈ 0.246 < 0.35 → 不再自动选中
    const penalized = recommendTransaction(
      baseline,
      input({
        ...baseInput,
        calibration: {
          autoSelectMinScore: 0.35,
          correctionWeights: { 'testnote|100-300|dining': 0.55 },
        },
      }),
    );
    expect(penalized.categoryId).toBe('dining');
    expect(penalized.categorySource).toBe('recent');

    // 阈值提升到 0.52：0.446 不够，加成 1.25 → 0.558 足够
    const strict = recommendTransaction(
      baseline,
      input({
        ...baseInput,
        calibration: { autoSelectMinScore: 0.52, correctionWeights: {} },
      }),
    );
    expect(strict.categorySource).toBe('recent');

    const boosted = recommendTransaction(
      baseline,
      input({
        ...baseInput,
        calibration: {
          autoSelectMinScore: 0.52,
          correctionWeights: { 'testnote|100-300|dining': 1.25 },
        },
      }),
    );
    expect(boosted.categoryId).toBe('dining');
    expect(boosted.categorySource).toBe('statistics');

    // 权重因子自身也被夹在 [0.25, 2]：极高权重不会放大到失控，极低权重不会清零
    const clampedHigh = recommendTransaction(
      baseline,
      input({
        ...baseInput,
        calibration: {
          autoSelectMinScore: 0.52,
          correctionWeights: { 'testnote|100-300|dining': 5 },
        },
      }),
    );
    expect(clampedHigh.categorySource).toBe('statistics');

    const clampedLow = recommendTransaction(
      baseline,
      input({
        ...baseInput,
        calibration: {
          autoSelectMinScore: 0.35,
          correctionWeights: { 'testnote|100-300|dining': 0.01 },
        },
      }),
    );
    expect(clampedLow.categorySource).toBe('recent');

    // 金额分桶不匹配的权重不生效
    const otherBucket = recommendTransaction(
      baseline,
      input({
        ...baseInput,
        calibration: {
          autoSelectMinScore: 0.35,
          correctionWeights: { 'testnote|10-30|dining': 0.55 },
        },
      }),
    );
    expect(otherBucket.categorySource).toBe('statistics');
  });

  it('pickAutoSelect 使用传入的校准阈值', () => {
    const tree = [{ id: 'p1', children: [{ id: 'c1', children: [] }] }];
    const scores = new Map([['c1', 0.3]]);
    expect(pickAutoSelect(tree, scores)).toBeNull();
    expect(pickAutoSelect(tree, scores, 0.25)).toEqual({
      categoryId: 'c1',
      expandParentId: 'p1',
    });
  });
});
