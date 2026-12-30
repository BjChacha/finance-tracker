import { getSetting, setSetting } from '@/db/settings';
import {
  buildClusterFallbackName,
  clusterFingerprint,
  detectProjectClusters,
  dismissClusterFingerprint,
  extractEntityTokens,
  readDismissedClusterFingerprints,
  type ClusterTransaction,
} from '../clustering';

let mockSeq = 0;

function tx(
  dateKey: string,
  overrides: Partial<ClusterTransaction> = {},
): ClusterTransaction {
  mockSeq += 1;
  return {
    id: `tx-${mockSeq}`,
    dateKey,
    type: 'expense',
    amount: 10_000,
    amountBaseCents: 10_000,
    currency: 'CNY',
    note: '',
    categoryId: null,
    categoryName: null,
    parentCategoryName: null,
    projectId: null,
    recurringRuleId: null,
    ...overrides,
  };
}

const TODAY = '2026-04-20';

beforeEach(() => {
  mockSeq = 0;
  jest.clearAllMocks();
});

describe('detectProjectClusters', () => {
  it('外币爆发：同币种 ≥3 笔且间隔 ≤4 天，窗口向两侧扩 1 天纳入 CNY', () => {
    const rows = [
      tx('2026-04-10', { currency: 'JPY' }),
      tx('2026-04-12', { currency: 'JPY' }),
      tx('2026-04-15', { currency: 'JPY' }),
      tx('2026-04-09', { note: '机场大巴' }),
      tx('2026-04-17', { note: '晚饭' }),
    ];
    const clusters = detectProjectClusters(rows, { today: TODAY });
    expect(clusters).toHaveLength(1);
    const cluster = clusters[0]!;
    expect(cluster.signal).toBe('foreign_currency');
    expect(cluster.currency).toBe('JPY');
    expect(cluster.name).toBe('外币行程 (JPY)');
    expect(cluster.startDateKey).toBe('2026-04-09');
    expect(cluster.endDateKey).toBe('2026-04-16');
    // 3 笔 JPY + 04-09 的 CNY（04-17 在扩展窗口外）
    expect(cluster.txCount).toBe(4);
    expect(cluster.transactionIds).not.toContain(rows[4]!.id);
    expect(cluster.expenseBaseCents).toBe(30_000 + 10_000);
  });

  it('外币爆发：间隔 >4 天会断开，不足 3 笔不生成候选', () => {
    const rows = [
      tx('2026-04-10', { currency: 'JPY' }),
      tx('2026-04-15', { currency: 'JPY' }),
      tx('2026-04-17', { currency: 'JPY' }),
    ];
    expect(detectProjectClusters(rows, { today: TODAY })).toEqual([]);
  });

  it('出行/专题关键词：7 天滑动窗口内 ≥3 笔命中，窗口内其他消费一并纳入候选', () => {
    const rows = [
      tx('2026-04-01', { note: '酒店' }),
      tx('2026-04-02', { note: '午饭' }),
      tx('2026-04-03', { note: '机票' }),
      tx('2026-04-05', { note: '门票' }),
      tx('2026-04-08', { note: '超市' }),
    ];
    const clusters = detectProjectClusters(rows, { today: TODAY });
    expect(clusters).toHaveLength(1);
    const cluster = clusters[0]!;
    expect(cluster.signal).toBe('travel_event');
    expect(cluster.name).toBe('4月出行/专题');
    expect(cluster.startDateKey).toBe('2026-04-01');
    expect(cluster.endDateKey).toBe('2026-04-05');
    expect(cluster.txCount).toBe(4);
    expect(cluster.transactionIds).not.toContain(rows[4]!.id);
  });

  it('出行/专题关键词：也命中出行分类名；超过 7 天不聚集', () => {
    const byCategory = [
      tx('2026-04-01', { categoryName: '旅行' }),
      tx('2026-04-03', { categoryName: '住宿' }),
      tx('2026-04-06', { categoryName: '门票' }),
    ];
    expect(detectProjectClusters(byCategory, { today: TODAY })[0]?.signal).toBe(
      'travel_event',
    );

    const spread = [
      tx('2026-04-01', { note: '酒店' }),
      tx('2026-04-05', { note: '机票' }),
      tx('2026-04-09', { note: '门票' }),
    ];
    expect(detectProjectClusters(spread, { today: TODAY })).toEqual([]);
  });

  it('备注实体词：30 天内 ≥3 笔共享 2–6 字实体词', () => {
    const rows = [
      tx('2026-03-20', { note: '云南机票' }),
      tx('2026-04-01', { note: '云南酒店' }),
      tx('2026-04-05', { note: '云南门票' }),
    ];
    const clusters = detectProjectClusters(rows, { today: TODAY });
    expect(clusters).toHaveLength(1);
    const cluster = clusters[0]!;
    expect(cluster.signal).toBe('note_entity');
    expect(cluster.token).toBe('云南');
    expect(cluster.name).toBe('云南专题');
    expect(cluster.txCount).toBe(3);
  });

  it('实体词超过 30 天不聚集；停用词不触发', () => {
    const spread = [
      tx('2026-03-01', { note: '云南机票' }),
      tx('2026-04-01', { note: '云南酒店' }),
      tx('2026-04-05', { note: '云南门票' }),
    ];
    expect(detectProjectClusters(spread, { today: TODAY })).toEqual([]);

    const stopwordRows = [
      tx('2026-04-01', { note: '午饭外卖' }),
      tx('2026-04-02', { note: '午饭外卖' }),
      tx('2026-04-03', { note: '午饭外卖' }),
    ];
    expect(detectProjectClusters(stopwordRows, { today: TODAY })).toEqual([]);
  });

  it('排除已归集、周期规则生成、180 天以外与已忽略的候选', () => {
    const base = [
      tx('2026-04-10', { currency: 'JPY' }),
      tx('2026-04-11', { currency: 'JPY' }),
      tx('2026-04-12', { currency: 'JPY' }),
    ];
    expect(detectProjectClusters(base, { today: TODAY })).toHaveLength(1);

    expect(
      detectProjectClusters(
        [base[0]!, { ...base[1]!, projectId: 'proj-1' }, base[2]!],
        { today: TODAY },
      ),
    ).toEqual([]);
    expect(
      detectProjectClusters(
        base.map((row) => ({ ...row, recurringRuleId: 'rule-1' })),
        { today: TODAY },
      ),
    ).toEqual([]);
    expect(
      detectProjectClusters(
        [
          tx('2025-01-01', { currency: 'JPY' }),
          tx('2025-01-02', { currency: 'JPY' }),
          tx('2025-01-03', { currency: 'JPY' }),
        ],
        { today: TODAY },
      ),
    ).toEqual([]);

    const cluster = detectProjectClusters(base, { today: TODAY })[0]!;
    expect(
      detectProjectClusters(base, {
        today: TODAY,
        dismissedFingerprints: [cluster.fingerprint],
      }),
    ).toEqual([]);
  });

  it('合并重叠窗口：外币爆发与出行关键词重叠时合并为一组', () => {
    const rows = [
      tx('2026-04-10', { currency: 'JPY' }),
      tx('2026-04-12', { currency: 'JPY' }),
      tx('2026-04-14', { currency: 'JPY' }),
      tx('2026-04-14', { note: '酒店' }),
      tx('2026-04-15', { note: '酒店' }),
      tx('2026-04-16', { note: '酒店' }),
    ];
    const clusters = detectProjectClusters(rows, { today: TODAY });
    expect(clusters).toHaveLength(1);
    const cluster = clusters[0]!;
    expect(cluster.signal).toBe('foreign_currency');
    expect(cluster.signals).toEqual(['foreign_currency', 'travel_event']);
    expect(cluster.startDateKey).toBe('2026-04-09');
    expect(cluster.endDateKey).toBe('2026-04-16');
    expect(cluster.txCount).toBe(6);
  });

  it('同一输入输出稳定且指纹只依赖交易 id 集合', () => {
    const rows = [
      tx('2026-04-10', { currency: 'JPY' }),
      tx('2026-04-11', { currency: 'JPY' }),
      tx('2026-04-12', { currency: 'JPY' }),
    ];
    const first = detectProjectClusters(rows, { today: TODAY });
    const second = detectProjectClusters([...rows].reverse(), { today: TODAY });
    expect(second).toEqual(first);
    expect(first[0]!.fingerprint).toBe(clusterFingerprint(['tx-3', 'tx-1', 'tx-2']));
    expect(clusterFingerprint(['b', 'a'])).toBe(clusterFingerprint(['a', 'b']));
  });
});

describe('entity token extraction & fallback names', () => {
  it('抽取 2–6 字中文实体词并过滤停用词/虚词', () => {
    expect(extractEntityTokens('今天午饭')).toEqual(new Set());
    expect(extractEntityTokens('云南大理')).toContain('云南');
    expect(extractEntityTokens('云南大理')).toContain('大理');
    expect(extractEntityTokens('大阪环球影城')).toContain('大阪');
    expect(extractEntityTokens('')).toEqual(new Set());
  });

  it('兜底命名覆盖三类信号', () => {
    expect(
      buildClusterFallbackName({
        signal: 'foreign_currency',
        currency: 'JPY',
        startDateKey: '2026-04-01',
      }),
    ).toBe('外币行程 (JPY)');
    expect(
      buildClusterFallbackName({
        signal: 'travel_event',
        startDateKey: '2026-04-01',
      }),
    ).toBe('4月出行/专题');
    expect(
      buildClusterFallbackName({
        signal: 'note_entity',
        token: '装修',
        startDateKey: '2026-04-01',
      }),
    ).toBe('装修专题');
  });
});

describe('dismissed fingerprints persistence', () => {
  it('读取 settings 中的指纹列表，忽略非法值', async () => {
    jest.mocked(getSetting).mockResolvedValueOnce(['pc_a', 42, '', null, 'pc_b'] as never);
    await expect(readDismissedClusterFingerprints()).resolves.toEqual(['pc_a', 'pc_b']);
    expect(getSetting).toHaveBeenCalledWith('projects.dismissedClusters.v1');
  });

  it('忽略指纹时去重写入 settings', async () => {
    jest.mocked(getSetting).mockResolvedValueOnce(['pc_a']);
    await expect(dismissClusterFingerprint('pc_a')).resolves.toEqual(['pc_a']);
    expect(setSetting).not.toHaveBeenCalled();

    jest.mocked(getSetting).mockResolvedValueOnce(['pc_a']);
    await expect(dismissClusterFingerprint('pc_b')).resolves.toEqual(['pc_a', 'pc_b']);
    expect(setSetting).toHaveBeenCalledWith('projects.dismissedClusters.v1', ['pc_a', 'pc_b']);
  });
});
