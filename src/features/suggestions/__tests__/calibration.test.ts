import type { MatchableRule } from '@/features/rules/model';
import type { SuggestionCorrectionEvent } from '@/features/rules/stats';
import {
  CALIBRATION_WINDOW_MS,
  MAX_CORRECTION_WEIGHTS,
  RULE_DISCOVERY_MIN_CONSISTENCY,
  RULE_DISCOVERY_MIN_COUNT,
  buildCalibration,
  calibrateAutoSelectMinScore,
  computeAcceptanceRate,
  computeCorrectionWeights,
  discoverRuleCandidates,
  type RuleCandidateTx,
} from '../calibration';
import {
  AUTO_SELECT_MIN_SCORE,
  MAX_AUTO_SELECT_SCORE,
  MIN_AUTO_SELECT_SCORE,
  clampAutoSelectMinScore,
} from '../model';

const NOW = Date.parse('2026-07-12T12:00:00');

function event(partial: Partial<SuggestionCorrectionEvent> = {}): SuggestionCorrectionEvent {
  return {
    noteKey: '瑞幸咖啡',
    amountBucket: '10-30',
    currency: 'CNY',
    hour: 9,
    predictedCategoryId: 'food',
    chosenCategoryId: 'food',
    origin: 'suggestion',
    accepted: true,
    at: NOW,
    ...partial,
  };
}

function tx(partial: Partial<RuleCandidateTx> = {}): RuleCandidateTx {
  return {
    type: 'expense',
    categoryId: 'food',
    note: '瑞幸咖啡',
    amount: 1800,
    ...partial,
  };
}

function rule(partial: Partial<MatchableRule> = {}): MatchableRule {
  return {
    enabled: 1,
    keyword: '瑞幸',
    matchType: null,
    amountMin: null,
    amountMax: null,
    ...partial,
  };
}

describe('clampAutoSelectMinScore', () => {
  it('限制在 [0.25, 0.55]，非法或缺失回退默认 0.35', () => {
    expect(clampAutoSelectMinScore(0.1)).toBe(MIN_AUTO_SELECT_SCORE);
    expect(clampAutoSelectMinScore(0.9)).toBe(MAX_AUTO_SELECT_SCORE);
    expect(clampAutoSelectMinScore(0.42)).toBe(0.42);
    expect(clampAutoSelectMinScore(Number.NaN)).toBe(AUTO_SELECT_MIN_SCORE);
    expect(clampAutoSelectMinScore(null)).toBe(AUTO_SELECT_MIN_SCORE);
    expect(clampAutoSelectMinScore(undefined)).toBe(AUTO_SELECT_MIN_SCORE);
  });
});

describe('computeAcceptanceRate', () => {
  it('无样本返回 null', () => {
    expect(computeAcceptanceRate([], NOW)).toBeNull();
  });

  it('只统计 30 天内、预测过分类的事件', () => {
    const events = [
      event({ accepted: true, at: NOW - 1000 }),
      event({ accepted: false, at: NOW - 2000 }),
      // 超过 30 天：忽略
      event({ accepted: true, at: NOW - CALIBRATION_WINDOW_MS - 1 }),
      // 没有预测分类（如仅规则填的）：不计入接受率
      event({ predictedCategoryId: null, accepted: true, at: NOW - 3000 }),
    ];
    expect(computeAcceptanceRate(events, NOW)).toBe(0.5);
  });

  it('全部为未预测分类事件时返回 null', () => {
    const events = [
      event({ predictedCategoryId: null, accepted: false }),
      event({ predictedCategoryId: null, accepted: true }),
    ];
    expect(computeAcceptanceRate(events, NOW)).toBeNull();
  });
});

describe('calibrateAutoSelectMinScore', () => {
  it('无样本使用默认阈值 0.35', () => {
    expect(calibrateAutoSelectMinScore([], NOW)).toBe(AUTO_SELECT_MIN_SCORE);
  });

  it('接受率高时阈值降低，接受率低时阈值提高', () => {
    const accepted = (count: number) =>
      Array.from({ length: count }, () => event({ accepted: true }));
    const rejected = (count: number) =>
      Array.from({ length: count }, () => event({ accepted: false }));

    // 100% 接受：0.15 → 夹到下限 0.25
    expect(calibrateAutoSelectMinScore(accepted(4), NOW)).toBe(MIN_AUTO_SELECT_SCORE);
    // 0% 接受：0.55 → 上限 0.55
    expect(calibrateAutoSelectMinScore(rejected(4), NOW)).toBe(MAX_AUTO_SELECT_SCORE);
    // 50% 接受：中性 0.35
    expect(calibrateAutoSelectMinScore([...accepted(2), ...rejected(2)], NOW)).toBe(0.35);
    // 60% 接受：0.35 - 0.1 * 0.4 = 0.31
    expect(calibrateAutoSelectMinScore([...accepted(3), ...rejected(2)], NOW)).toBeCloseTo(0.31, 5);
    // 40% 接受：0.35 + 0.1 * 0.4 = 0.39
    expect(calibrateAutoSelectMinScore([...accepted(2), ...rejected(3)], NOW)).toBeCloseTo(0.39, 5);
  });

  it('30 天前的事件不参与校准', () => {
    const stale = Array.from({ length: 5 }, () =>
      event({ accepted: false, at: NOW - CALIBRATION_WINDOW_MS - 1 }),
    );
    expect(calibrateAutoSelectMinScore(stale, NOW)).toBe(AUTO_SELECT_MIN_SCORE);
  });
});

describe('computeCorrectionWeights', () => {
  it('拒绝预测分类时温和惩罚并在选中分类上记录加成', () => {
    const weights = computeCorrectionWeights(
      [event({ predictedCategoryId: 'food', chosenCategoryId: 'drinks', accepted: false })],
      NOW,
    );
    expect(weights['瑞幸咖啡|10-30|food']).toBe(0.88);
    expect(weights['瑞幸咖啡|10-30|drinks']).toBe(1.08);
    // token 展开：CJK gram 同样带权重
    expect(weights['咖啡|10-30|food']).toBe(0.88);
    expect(weights['瑞幸|10-30|drinks']).toBe(1.08);
  });

  it('无条件采纳同一分类时只记录温和加成', () => {
    const weights = computeCorrectionWeights(
      [event({ predictedCategoryId: 'food', chosenCategoryId: 'food', accepted: true })],
      NOW,
    );
    expect(weights['瑞幸咖啡|10-30|food']).toBe(1.08);
  });

  it('重复拒绝/采纳夹在 [0.55, 1.25]', () => {
    const rejected = Array.from({ length: 6 }, () =>
      event({ predictedCategoryId: 'food', chosenCategoryId: 'drinks', accepted: false }),
    );
    const weights = computeCorrectionWeights(rejected, NOW);
    expect(weights['瑞幸咖啡|10-30|food']).toBe(0.55);
    expect(weights['瑞幸咖啡|10-30|drinks']).toBe(1.25);
  });

  it('同一 key 的采纳与拒绝按净次数计算，净值为 1 时省略', () => {
    // 3 次采纳 food - 2 次拒绝 food：1 + 0.24 - 0.24 = 1 → 不写入
    const events = [
      ...Array.from({ length: 3 }, () =>
        event({ predictedCategoryId: 'food', chosenCategoryId: 'food', accepted: true }),
      ),
      ...Array.from({ length: 2 }, () =>
        event({ predictedCategoryId: 'food', chosenCategoryId: 'drinks', accepted: false }),
      ),
    ];
    const weights = computeCorrectionWeights(events, NOW);
    expect(weights['瑞幸咖啡|10-30|food']).toBeUndefined();
    expect(weights['瑞幸咖啡|10-30|drinks']).toBe(1.16);
  });

  it('净次数为正时保留温和加成', () => {
    const events = [
      ...Array.from({ length: 2 }, () =>
        event({ predictedCategoryId: 'food', chosenCategoryId: 'food', accepted: true }),
      ),
      event({ predictedCategoryId: 'food', chosenCategoryId: 'drinks', accepted: false }),
    ];
    const weights = computeCorrectionWeights(events, NOW);
    expect(weights['瑞幸咖啡|10-30|food']).toBe(1.04);
  });

  it('忽略过期事件与空备注事件', () => {
    expect(
      computeCorrectionWeights(
        [event({ accepted: false, chosenCategoryId: 'drinks', at: NOW - CALIBRATION_WINDOW_MS - 1 })],
        NOW,
      ),
    ).toEqual({});
    expect(
      computeCorrectionWeights(
        [event({ noteKey: '', accepted: false, chosenCategoryId: 'drinks' })],
        NOW,
      ),
    ).toEqual({});
  });

  it('缺少金额分桶时归入 unknown', () => {
    const weights = computeCorrectionWeights(
      [event({ amountBucket: '', predictedCategoryId: 'food', chosenCategoryId: 'food' })],
      NOW,
    );
    expect(weights['瑞幸咖啡|unknown|food']).toBe(1.08);
  });

  it('权重表最多保留 MAX_CORRECTION_WEIGHTS 条', () => {
    const events: SuggestionCorrectionEvent[] = [];
    for (let i = 0; i < 150; i += 1) {
      // 3 字母纯 ASCII token（无数字、无空格），每个事件产生 2 个权重 key
      const token =
        'z' +
        String.fromCharCode(97 + Math.floor(i / 26)) +
        String.fromCharCode(97 + (i % 26));
      events.push(
        event({
          noteKey: token,
          predictedCategoryId: 'food',
          chosenCategoryId: 'drinks',
          accepted: false,
        }),
      );
    }
    const weights = computeCorrectionWeights(events, NOW);
    expect(Object.keys(weights)).toHaveLength(MAX_CORRECTION_WEIGHTS);
  });
});

describe('buildCalibration', () => {
  it('同时产出校准阈值与纠偏权重', () => {
    const events = Array.from({ length: 4 }, () =>
      event({ predictedCategoryId: 'food', chosenCategoryId: 'drinks', accepted: false }),
    );
    const calibration = buildCalibration(events, NOW);
    expect(calibration.autoSelectMinScore).toBe(MAX_AUTO_SELECT_SCORE);
    expect(calibration.correctionWeights['瑞幸咖啡|10-30|drinks']).toBeGreaterThan(1);
  });
});

describe('discoverRuleCandidates', () => {
  it('同一备注映射同一分类 >= 3 次且一致率 >= 80% 时产出候选', () => {
    const candidates = discoverRuleCandidates({
      transactions: [tx(), tx(), tx()],
    });
    expect(candidates).toEqual([
      {
        keyword: '瑞幸咖啡',
        matchType: 'expense',
        categoryId: 'food',
        hitCount: 3,
        consistency: 1,
      },
    ]);
    expect(RULE_DISCOVERY_MIN_COUNT).toBe(3);
    expect(RULE_DISCOVERY_MIN_CONSISTENCY).toBe(0.8);
  });

  it('命中次数不足 3 或一致率低于 80% 不产出', () => {
    expect(discoverRuleCandidates({ transactions: [tx(), tx()] })).toEqual([]);

    // 4 笔中 3 笔 food：一致率 0.75 < 0.8
    expect(
      discoverRuleCandidates({
        transactions: [tx(), tx(), tx(), tx({ categoryId: 'other' })],
      }),
    ).toEqual([]);

    // 5 笔中 4 笔 food：一致率 0.8，刚好通过
    const candidates = discoverRuleCandidates({
      transactions: [tx(), tx(), tx(), tx(), tx({ categoryId: 'other' })],
    });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ hitCount: 4, consistency: 0.8 });
  });

  it('已被忽略的关键词或 keyword|categoryId 不再产出', () => {
    const transactions = [tx(), tx(), tx()];
    expect(discoverRuleCandidates({ transactions, dismissed: ['瑞幸咖啡'] })).toEqual([]);
    expect(discoverRuleCandidates({ transactions, dismissed: ['瑞幸咖啡|food'] })).toEqual([]);
    expect(discoverRuleCandidates({ transactions, dismissed: [' 瑞幸咖啡 '] })).toEqual([]);
    expect(discoverRuleCandidates({ transactions, dismissed: ['别的商户'] })).toHaveLength(1);
  });

  it('启用中的规则已覆盖该备注时跳过，禁用规则不算覆盖', () => {
    const transactions = [tx(), tx(), tx()];
    expect(
      discoverRuleCandidates({ transactions, rules: [rule({ keyword: '瑞幸' })] }),
    ).toEqual([]);

    const disabled = discoverRuleCandidates({
      transactions,
      rules: [rule({ keyword: '瑞幸', enabled: 0 })],
    });
    expect(disabled).toHaveLength(1);

    const unrelated = discoverRuleCandidates({
      transactions,
      rules: [rule({ keyword: '山姆' })],
    });
    expect(unrelated).toHaveLength(1);
  });

  it('规则类型或金额不匹配时不算已覆盖', () => {
    const transactions = [tx(), tx(), tx()];
    // 仅收入规则不应压掉支出候选
    expect(
      discoverRuleCandidates({
        transactions,
        rules: [rule({ keyword: '瑞幸', matchType: 'income' })],
      }),
    ).toHaveLength(1);
    // 金额区间不包含样本金额：不覆盖
    expect(
      discoverRuleCandidates({
        transactions,
        rules: [rule({ keyword: '瑞幸', amountMin: 5000, amountMax: 6000 })],
      }),
    ).toHaveLength(1);
    // 金额区间覆盖样本：覆盖
    expect(
      discoverRuleCandidates({
        transactions,
        rules: [rule({ keyword: '瑞幸', amountMin: 1000, amountMax: 3000 })],
      }),
    ).toEqual([]);
  });

  it('类型一致率 >= 80% 才推断 matchType，否则为 null', () => {
    const consistent = discoverRuleCandidates({
      transactions: [
        tx(),
        tx(),
        tx(),
        tx(),
        tx({ type: 'income' }),
      ],
    });
    expect(consistent[0]?.matchType).toBe('expense');

    const mixed = discoverRuleCandidates({
      transactions: [tx(), tx(), tx(), tx({ type: 'income' })],
    });
    expect(mixed[0]?.matchType).toBeNull();
  });

  it('纠偏事件也可参与发现（无原始交易样本时 matchType 为 null）', () => {
    const corrections = Array.from({ length: 3 }, () =>
      event({
        noteKey: '山姆会员店',
        predictedCategoryId: null,
        chosenCategoryId: 'groceries',
        origin: 'rule',
        accepted: false,
      }),
    );
    expect(discoverRuleCandidates({ transactions: [], corrections })).toEqual([
      {
        keyword: '山姆会员店',
        matchType: null,
        categoryId: 'groceries',
        hitCount: 3,
        consistency: 1,
      },
    ]);
  });

  it('交易与纠偏事件合并统计', () => {
    const corrections = [
      event({ noteKey: '瑞幸咖啡', chosenCategoryId: 'food', accepted: true }),
    ];
    const candidates = discoverRuleCandidates({
      transactions: [tx(), tx()],
      corrections,
    });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ hitCount: 3, consistency: 1 });
  });

  it('备注归一化后大小写/空白不同的同一商户归为一组', () => {
    const candidates = discoverRuleCandidates({
      transactions: [
        tx({ note: 'Starbucks Coffee' }),
        tx({ note: 'starbucks coffee' }),
        tx({ note: 'STARBUCKS COFFEE' }),
      ],
    });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.keyword).toBe('starbucks coffee');
    expect(candidates[0]?.hitCount).toBe(3);
  });

  it('过短/空备注与无分类交易被跳过', () => {
    expect(
      discoverRuleCandidates({
        transactions: [tx({ note: 'a' }), tx({ note: 'a' }), tx({ note: 'a' })],
      }),
    ).toEqual([]);
    expect(
      discoverRuleCandidates({
        transactions: [
          tx({ categoryId: null }),
          tx({ categoryId: null }),
          tx({ categoryId: null }),
        ],
      }),
    ).toEqual([]);
  });

  it('按 hitCount、consistency、keyword 排序', () => {
    const candidates = discoverRuleCandidates({
      transactions: [
        tx({ note: '商户乙' }),
        tx({ note: '商户乙' }),
        tx({ note: '商户乙' }),
        tx({ note: '商户甲' }),
        tx({ note: '商户甲' }),
        tx({ note: '商户甲' }),
        tx({ note: '商户甲' }),
      ],
    });
    expect(candidates.map((candidate) => candidate.keyword)).toEqual(['商户甲', '商户乙']);
    expect(candidates[0]?.hitCount).toBe(4);
    expect(candidates[1]?.hitCount).toBe(3);
  });
});
