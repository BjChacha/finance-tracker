// Stub db so importing repository does not initialise expo-sqlite (unavailable under jest/node).
jest.mock('@/db/client', () => ({ db: { select: jest.fn() } }));
jest.mock('@/db/settings', () => ({
  getSetting: jest.fn(),
  setSetting: jest.fn(),
  getSettingSync: jest.fn(() => null),
}));

import { db } from '@/db/client';
import { getSetting, setSetting } from '@/db/settings';
import { SUGGESTION_CORRECTIONS_KEY } from '@/features/rules/stats';
import { buildBaseline, type Baseline, type BaselineRow, type StoredBaseline } from '../model';
import {
  CALIBRATION_KEY,
  DISMISSED_RULE_CANDIDATES_KEY,
  RULE_CANDIDATES_KEY,
  dismissRuleCandidate,
  emptyBaseline,
  getDismissedRuleCandidates,
  listRuleCandidates,
  readCalibration,
  readCachedBaseline,
  rebuildBaselineIfNeeded,
  refreshRuleCandidates,
  writeCalibration,
  type RuleCandidateListItem,
} from '../repository';

const BASELINE_KEY = 'suggest.baseline';
const mockSelect = db.select as unknown as jest.Mock;
const mockGetSetting = getSetting as unknown as jest.Mock;
const mockSetSetting = setSetting as unknown as jest.Mock;

const mockStore = new Map<string, unknown>();

function selectChain(rows: unknown[]) {
  const node: Record<string, unknown> = {};
  const self = () => node;
  for (const method of ['from', 'where', 'orderBy', 'limit', 'offset']) {
    node[method] = jest.fn(self);
  }
  node.then = (
    onFulfilled: (value: unknown) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) => Promise.resolve(rows).then(onFulfilled, onRejected);
  node.catch = (onRejected: (reason: unknown) => unknown) =>
    Promise.resolve(rows).catch(onRejected);
  node.finally = (onFinally: () => void) => Promise.resolve(rows).finally(onFinally);
  return node;
}

function queueSelect(...responses: unknown[][]) {
  const queue = [...responses];
  mockSelect.mockImplementation(() => selectChain(queue.shift() ?? []));
}

function row(partial: Partial<BaselineRow> = {}): BaselineRow {
  const dateKey = partial.dateKey ?? '2026-07-01';
  return {
    type: 'expense',
    categoryId: 'food',
    accountId: 'a1',
    toAccountId: null,
    amount: 1800,
    currency: 'CNY',
    date: Date.parse(`${dateKey}T12:00:00`),
    dateKey,
    note: '瑞幸咖啡',
    ...partial,
  };
}

function stored(baseline: Baseline, meta = { builtAt: 1, txCount: 1, maxUpdatedAt: 42 }): StoredBaseline {
  return { baseline, meta };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
  mockSelect.mockReset();
  mockGetSetting.mockImplementation(async (key: string) =>
    mockStore.has(key) ? mockStore.get(key) : null,
  );
  mockSetSetting.mockImplementation(async (key: string, value: unknown) => {
    mockStore.set(key, value);
  });
});

describe('readCachedBaseline (hot path)', () => {
  it('真正冷启动时返回空基线，且绝不触发任何 SQLite 查询', async () => {
    const baseline = await readCachedBaseline();
    expect(baseline).toEqual(emptyBaseline());
    expect(baseline.v).toBe(5);
    expect(baseline.noteTokenEntries).toEqual([]);
    expect(mockSelect).not.toHaveBeenCalled();
  });

  it('有缓存时即使略过期也立即返回缓存（不扫描历史表）', async () => {
    const cached = buildBaseline([row()]);
    // meta 里的计数与真实交易不一致（表示略过期），仍应原样返回热缓存
    mockStore.set(BASELINE_KEY, stored(cached, { builtAt: 1, txCount: 0, maxUpdatedAt: 0 }));

    const baseline = await readCachedBaseline();
    expect(baseline).toEqual(cached);
    expect(baseline.noteTokenEntries.some((entry) => entry.token === '瑞幸咖啡')).toBe(true);
    expect(mockSelect).not.toHaveBeenCalled();
  });

  it('兼容旧缓存 v4：补齐 noteTokenEntries 并归一化到 v5', async () => {
    const legacy = {
      baseline: {
        v: 4,
        entries: { expense: [], income: [], transfer: [] },
        accountEntries: { expense: [], income: [] },
        transferPairs: [],
        identityEntries: [],
      },
      meta: { builtAt: 1, txCount: 0, maxUpdatedAt: 0 },
    };
    mockStore.set(BASELINE_KEY, legacy);

    const baseline = await readCachedBaseline();
    expect(baseline.v).toBe(5);
    expect(baseline.noteTokenEntries).toEqual([]);
    expect(baseline.entries.expense).toEqual([]);
    expect(mockSelect).not.toHaveBeenCalled();
  });

  it('缓存损坏时退回空基线', async () => {
    mockStore.set(BASELINE_KEY, { baseline: { noteTokenEntries: [] }, meta: {} });
    expect(await readCachedBaseline()).toEqual(emptyBaseline());
    expect(mockSelect).not.toHaveBeenCalled();
  });
});

describe('rebuildBaselineIfNeeded (idle path)', () => {
  it('存储有效且交易签名未变时直接返回，不扫描历史交易', async () => {
    const cached = buildBaseline([row()]);
    mockStore.set(BASELINE_KEY, stored(cached, { builtAt: 1, txCount: 1, maxUpdatedAt: 42 }));
    queueSelect([{ count: 1, maxUpdatedAt: 42 }]);

    const result = await rebuildBaselineIfNeeded();

    expect(result).toEqual(cached);
    expect(mockSelect).toHaveBeenCalledTimes(1); // 只有 txSignature 查询
    expect(mockSetSetting).not.toHaveBeenCalled();
  });

  it('交易变化时重建 Baseline v5 并写回 settings（含 noteTokenEntries 与 meta）', async () => {
    const cached = buildBaseline([]);
    mockStore.set(BASELINE_KEY, stored(cached, { builtAt: 1, txCount: 1, maxUpdatedAt: 42 }));
    queueSelect(
      [{ count: 2, maxUpdatedAt: 99 }],
      [row({ dateKey: '2026-07-02' })],
    );

    const result = await rebuildBaselineIfNeeded();

    expect(result.v).toBe(5);
    const token = result.noteTokenEntries.find((entry) => entry.token === '瑞幸咖啡');
    expect(token).toMatchObject({ count: 1, lastDateKey: '2026-07-02' });
    expect(mockSelect).toHaveBeenCalledTimes(2);
    expect(mockStore.get(BASELINE_KEY)).toEqual({
      baseline: result,
      meta: { builtAt: expect.any(Number), txCount: 2, maxUpdatedAt: 99 },
    });
  });

  it('旧版本存储（v4）即使签名一致也会重建', async () => {
    const legacy = {
      baseline: {
        v: 4,
        entries: { expense: [], income: [], transfer: [] },
        accountEntries: { expense: [], income: [] },
        transferPairs: [],
        identityEntries: [],
      },
      meta: { builtAt: 1, txCount: 1, maxUpdatedAt: 42 },
    };
    mockStore.set(BASELINE_KEY, legacy);
    queueSelect([{ count: 1, maxUpdatedAt: 42 }], [row()]);

    const result = await rebuildBaselineIfNeeded();

    expect(result.v).toBe(5);
    expect(result.noteTokenEntries.length).toBeGreaterThan(0);
    expect(mockSelect).toHaveBeenCalledTimes(2);
  });

  it('冷启动（无缓存）时重建并写回', async () => {
    queueSelect([{ count: 0, maxUpdatedAt: 0 }], []);

    const result = await rebuildBaselineIfNeeded();

    expect(result).toEqual(emptyBaseline());
    expect(mockStore.get(BASELINE_KEY)).toMatchObject({
      meta: { txCount: 0, maxUpdatedAt: 0 },
    });
  });
});

describe('readCalibration / writeCalibration', () => {
  it('缺失时返回默认校准（阈值 0.35，无纠偏）', async () => {
    expect(await readCalibration()).toEqual({ autoSelectMinScore: 0.35, correctionWeights: {} });
  });

  it('写入时夹紧阈值与权重并持久化，读取得到同一结果', async () => {
    const written = await writeCalibration({
      autoSelectMinScore: 0.99,
      correctionWeights: {
        'a|b|c': 5,
        'x|y|z': 0.01,
        'bad|b|c': Number.NaN,
      },
    });
    expect(written).toEqual({
      autoSelectMinScore: 0.55,
      correctionWeights: { 'a|b|c': 2, 'x|y|z': 0.25 },
    });
    expect(mockStore.get(CALIBRATION_KEY)).toEqual(written);
    expect(await readCalibration()).toEqual(written);

    const lower = await writeCalibration({ autoSelectMinScore: 0.01, correctionWeights: {} });
    expect(lower.autoSelectMinScore).toBe(0.25);
  });

  it('损坏的存储回退默认值', async () => {
    mockStore.set(CALIBRATION_KEY, { autoSelectMinScore: 'bad', correctionWeights: null });
    expect(await readCalibration()).toEqual({ autoSelectMinScore: 0.35, correctionWeights: {} });
  });
});

describe('dismissRuleCandidate / getDismissedRuleCandidates', () => {
  it('忽略候选会归一化并去重持久化', async () => {
    expect(await getDismissedRuleCandidates()).toEqual([]);

    await dismissRuleCandidate('  瑞幸咖啡 ');
    await dismissRuleCandidate('瑞幸咖啡');
    await dismissRuleCandidate('ABC');
    await dismissRuleCandidate('   ');

    expect(await getDismissedRuleCandidates()).toEqual(['瑞幸咖啡', 'abc']);
  });

  it('非数组存储视为空', async () => {
    mockStore.set(DISMISSED_RULE_CANDIDATES_KEY, 'oops');
    expect(await getDismissedRuleCandidates()).toEqual([]);
  });

  it('最多保留 200 条忽略项（保留最新）', async () => {
    for (let i = 0; i < 205; i += 1) {
      await dismissRuleCandidate(`term${i}`);
    }
    const dismissed = await getDismissedRuleCandidates();
    expect(dismissed).toHaveLength(200);
    expect(dismissed).toContain('term204');
    expect(dismissed).not.toContain('term4');
  });
});

describe('listRuleCandidates', () => {
  const CANDIDATES: RuleCandidateListItem[] = [
    {
      keyword: '瑞幸咖啡',
      matchType: 'expense',
      categoryId: 'food',
      hitCount: 3,
      consistency: 1,
      categoryName: '餐饮',
    },
    {
      keyword: '山姆会员店',
      matchType: null,
      categoryId: 'groceries',
      hitCount: 4,
      consistency: 0.9,
      categoryName: '日用',
    },
    {
      keyword: '滴滴出行',
      matchType: 'expense',
      categoryId: 'transport',
      hitCount: 5,
      consistency: 1,
      categoryName: '交通',
    },
    {
      keyword: '',
      matchType: 'expense',
      categoryId: 'x',
      hitCount: 3,
      consistency: 1,
    },
  ];

  it('过滤已忽略、已被启用规则覆盖与无效条目', async () => {
    mockStore.set(RULE_CANDIDATES_KEY, CANDIDATES);
    mockStore.set(DISMISSED_RULE_CANDIDATES_KEY, ['山姆会员店']);
    queueSelect([
      { enabled: 1, keyword: '瑞幸', matchType: 'expense', amountMin: null, amountMax: null },
    ]);

    const result = await listRuleCandidates();
    expect(result.map((candidate) => candidate.keyword)).toEqual(['滴滴出行']);
  });

  it('类型不匹配的启用规则不会隐藏候选', async () => {
    mockStore.set(RULE_CANDIDATES_KEY, CANDIDATES);
    queueSelect([
      { enabled: 1, keyword: '瑞幸', matchType: 'income', amountMin: null, amountMax: null },
      { enabled: 1, keyword: '滴滴', matchType: 'income', amountMin: null, amountMax: null },
    ]);

    const result = await listRuleCandidates();
    // 山姆会员店没有类型限制、也未被任何规则关键词命中，保留
    expect(result.map((candidate) => candidate.keyword)).toEqual([
      '瑞幸咖啡',
      '山姆会员店',
      '滴滴出行',
    ]);
  });

  it('无存储时返回空数组', async () => {
    queueSelect([]);
    expect(await listRuleCandidates()).toEqual([]);
  });
});

describe('refreshRuleCandidates', () => {
  it('扫描交易 + 纠偏事件，补齐分类名并持久化候选', async () => {
    mockStore.set(SUGGESTION_CORRECTIONS_KEY, []);
    queueSelect(
      // 1) 近 180 天交易
      [
        { type: 'expense', categoryId: 'food', note: '瑞幸咖啡', amount: 1800, dateKey: '2026-07-01' },
        { type: 'expense', categoryId: 'food', note: '瑞幸咖啡', amount: 1800, dateKey: '2026-07-02' },
        { type: 'expense', categoryId: 'food', note: '瑞幸咖啡', amount: 1800, dateKey: '2026-07-03' },
      ],
      // 2) 启用规则
      [],
      // 3) 全部分类名
      [{ id: 'food', name: '餐饮' }],
    );

    const candidates = await refreshRuleCandidates();

    expect(candidates).toEqual([
      {
        keyword: '瑞幸咖啡',
        matchType: 'expense',
        categoryId: 'food',
        hitCount: 3,
        consistency: 1,
        categoryName: '餐饮',
      },
    ]);
    expect(mockStore.get(RULE_CANDIDATES_KEY)).toEqual(candidates);
  });

  it('已被忽略的候选不会再次出现', async () => {
    mockStore.set(SUGGESTION_CORRECTIONS_KEY, []);
    mockStore.set(DISMISSED_RULE_CANDIDATES_KEY, ['瑞幸咖啡']);
    queueSelect(
      [
        { type: 'expense', categoryId: 'food', note: '瑞幸咖啡', amount: 1800, dateKey: '2026-07-01' },
        { type: 'expense', categoryId: 'food', note: '瑞幸咖啡', amount: 1800, dateKey: '2026-07-02' },
        { type: 'expense', categoryId: 'food', note: '瑞幸咖啡', amount: 1800, dateKey: '2026-07-03' },
      ],
      [],
      [{ id: 'food', name: '餐饮' }],
    );

    expect(await refreshRuleCandidates()).toEqual([]);
  });
});
