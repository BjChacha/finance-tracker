import type { TransactionType } from '@/db/schema';
import { matchesRule, type MatchableRule } from '@/features/rules/model';
import type { SuggestionCorrectionEvent } from '@/features/rules/stats';
import {
  AUTO_SELECT_MIN_SCORE,
  clampAutoSelectMinScore,
  type SuggestionCalibration,
} from './model';
import { correctionWeightKey, noteKeyFromNote, tokenizeNote } from './note-tokens';

/* ------------------------------- 校准常量 ------------------------------- */

export const CALIBRATION_WINDOW_DAYS = 30;
export const CALIBRATION_WINDOW_MS = CALIBRATION_WINDOW_DAYS * 86_400_000;
/** 单个 key 的纠偏权重范围（温和，避免把一次误判放大成硬规则） */
export const CORRECTION_WEIGHT_MIN = 0.55;
export const CORRECTION_WEIGHT_MAX = 1.25;
export const CORRECTION_WEIGHT_CHOSEN_STEP = 0.08;
export const CORRECTION_WEIGHT_REJECTED_STEP = 0.12;
/** 纠偏权重表最多保留的条目数（紧凑写回 settings） */
export const MAX_CORRECTION_WEIGHTS = 200;

export const RULE_DISCOVERY_MIN_COUNT = 3;
export const RULE_DISCOVERY_MIN_CONSISTENCY = 0.8;

function isRecent(event: SuggestionCorrectionEvent, now: number): boolean {
  return Number.isFinite(event.at) && event.at >= now - CALIBRATION_WINDOW_MS;
}

/* ------------------------------ 阈值校准 ------------------------------ */

/**
 * 近 30 天「预测过分类的事件」接受率（0-1）；没有样本时返回 null。
 */
export function computeAcceptanceRate(
  events: readonly SuggestionCorrectionEvent[],
  now: number = Date.now(),
): number | null {
  let total = 0;
  let accepted = 0;
  for (const event of events) {
    if (!isRecent(event, now)) continue;
    if (event.predictedCategoryId === null) continue;
    total += 1;
    if (event.accepted) accepted += 1;
  }
  return total > 0 ? accepted / total : null;
}

/**
 * 根据滚动 30 天接受率校准自动选中阈值：
 * - 无样本：默认 0.35
 * - 接受率 50%：0.35（中性）
 * - 接受率越高阈值越低（最低 0.25），越低阈值越高（最高 0.55）
 */
export function calibrateAutoSelectMinScore(
  events: readonly SuggestionCorrectionEvent[],
  now: number = Date.now(),
): number {
  const rate = computeAcceptanceRate(events, now);
  if (rate === null) return AUTO_SELECT_MIN_SCORE;
  const raw = AUTO_SELECT_MIN_SCORE + (0.5 - rate) * 0.4;
  return clampAutoSelectMinScore(Math.round(raw * 1000) / 1000);
}

/* ------------------------------ 纠偏权重 ------------------------------ */

/**
 * 从近期 override / 采纳事件生成紧凑的纠偏权重表：
 * key = `token|amountBucket|categoryId`；重复被拒绝的预测分类被温和惩罚（<1），
 * 反复被选中的分类获得温和加成（>1）。同一 key 同时有采纳与拒绝时按净次数计算。
 */
export function computeCorrectionWeights(
  events: readonly SuggestionCorrectionEvent[],
  now: number = Date.now(),
): Record<string, number> {
  const chosenCounts = new Map<string, number>();
  const rejectedCounts = new Map<string, number>();
  const bump = (map: Map<string, number>, key: string) => {
    map.set(key, (map.get(key) ?? 0) + 1);
  };

  for (const event of events) {
    if (!isRecent(event, now)) continue;
    const tokens = tokenizeNote(event.noteKey);
    if (tokens.length === 0) continue;
    const bucket = event.amountBucket || 'unknown';
    const chosen = event.chosenCategoryId;
    const predicted = event.predictedCategoryId;
    for (const token of tokens) {
      if (chosen && (event.accepted || chosen !== predicted)) {
        bump(chosenCounts, correctionWeightKey(token, bucket, chosen));
      }
      if (predicted && (!event.accepted || chosen !== predicted)) {
        bump(rejectedCounts, correctionWeightKey(token, bucket, predicted));
      }
    }
  }

  const keys = new Set<string>([...chosenCounts.keys(), ...rejectedCounts.keys()]);
  const scored: { key: string; weight: number; confidence: number }[] = [];
  for (const key of keys) {
    const chosen = chosenCounts.get(key) ?? 0;
    const rejected = rejectedCounts.get(key) ?? 0;
    const raw =
      1 +
      CORRECTION_WEIGHT_CHOSEN_STEP * chosen -
      CORRECTION_WEIGHT_REJECTED_STEP * rejected;
    const weight = Math.round(
      Math.min(CORRECTION_WEIGHT_MAX, Math.max(CORRECTION_WEIGHT_MIN, raw)) * 100,
    ) / 100;
    if (weight === 1) continue;
    scored.push({ key, weight, confidence: Math.abs(weight - 1) * (chosen + rejected) });
  }

  scored.sort((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });

  const weights: Record<string, number> = {};
  for (const item of scored.slice(0, MAX_CORRECTION_WEIGHTS)) {
    weights[item.key] = item.weight;
  }
  return weights;
}

export function buildCalibration(
  events: readonly SuggestionCorrectionEvent[],
  now: number = Date.now(),
): SuggestionCalibration {
  return {
    autoSelectMinScore: calibrateAutoSelectMinScore(events, now),
    correctionWeights: computeCorrectionWeights(events, now),
  };
}

/* ---------------------------- 自动规则候选发现 ---------------------------- */

export type RuleCandidateTx = {
  type: TransactionType;
  categoryId: string | null;
  note: string;
  /** 交易币种金额（分），用于判断现有规则是否已覆盖 */
  amount?: number;
  dateKey?: string;
};

export type RuleCandidate = {
  keyword: string;
  matchType: TransactionType | null;
  categoryId: string;
  hitCount: number;
  consistency: number;
};

export type DiscoverRuleCandidatesInput = {
  transactions: readonly RuleCandidateTx[];
  corrections?: readonly SuggestionCorrectionEvent[];
  /** 现有规则（只把 enabled === 1 视为已存在） */
  rules?: readonly MatchableRule[];
  /** 已被用户忽略的关键词 / noteKey */
  dismissed?: readonly string[];
  minCount?: number;
  minConsistency?: number;
};

type CandidateGroup = {
  key: string;
  total: number;
  categoryCounts: Map<string, number>;
  typeCounts: Map<TransactionType, number>;
  samples: RuleCandidateTx[];
};

function ruleCoversCandidate(
  rule: MatchableRule,
  keyword: string,
  samples: readonly RuleCandidateTx[],
): boolean {
  for (const sample of samples) {
    if (
      matchesRule(rule, {
        type: sample.type,
        amount: sample.amount ?? Number.MAX_SAFE_INTEGER,
        note: sample.note,
      })
    ) {
      return true;
    }
  }
  // 有原始交易样本时以真实匹配为准（类型/金额不符的规则不应压掉候选）；
  // 只有纠偏事件（无原始交易样本）时才退化为关键词包含判断。
  if (samples.length > 0) return false;
  const ruleKeyword = rule.keyword.trim().toLowerCase();
  if (!ruleKeyword) return false;
  return keyword.toLowerCase().includes(ruleKeyword);
}

/**
 * 扫描近期交易（+ 纠偏事件）：同一归一化 noteKey 映射到同一 categoryId
 * 至少 minCount 次且一致率 >= minConsistency、没有被启用中的规则覆盖、
 * 且未被忽略时，产出建议规则。
 */
export function discoverRuleCandidates(
  input: DiscoverRuleCandidatesInput,
): RuleCandidate[] {
  const minCount = input.minCount ?? RULE_DISCOVERY_MIN_COUNT;
  const minConsistency = input.minConsistency ?? RULE_DISCOVERY_MIN_CONSISTENCY;
  const groups = new Map<string, CandidateGroup>();

  const ensureGroup = (key: string): CandidateGroup => {
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        total: 0,
        categoryCounts: new Map(),
        typeCounts: new Map(),
        samples: [],
      };
      groups.set(key, group);
    }
    return group;
  };

  for (const tx of input.transactions) {
    if (!tx.categoryId) continue;
    const key = noteKeyFromNote(tx.note);
    if (!key) continue;
    const group = ensureGroup(key);
    group.total += 1;
    group.categoryCounts.set(
      tx.categoryId,
      (group.categoryCounts.get(tx.categoryId) ?? 0) + 1,
    );
    group.typeCounts.set(tx.type, (group.typeCounts.get(tx.type) ?? 0) + 1);
    group.samples.push(tx);
  }

  for (const event of input.corrections ?? []) {
    if (!event.chosenCategoryId) continue;
    const key = noteKeyFromNote(event.noteKey);
    if (!key) continue;
    const group = ensureGroup(key);
    group.total += 1;
    group.categoryCounts.set(
      event.chosenCategoryId,
      (group.categoryCounts.get(event.chosenCategoryId) ?? 0) + 1,
    );
  }

  const enabledRules = (input.rules ?? []).filter((rule) => rule.enabled === 1);
  const dismissed = new Set(
    (input.dismissed ?? []).map((value) => value.trim().toLowerCase()).filter(Boolean),
  );
  const candidates: RuleCandidate[] = [];

  for (const group of groups.values()) {
    if (group.total < minCount) continue;
    const categories = [...group.categoryCounts.entries()].sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
    });
    const top = categories[0];
    if (!top) continue;
    const [categoryId, hitCount] = top;
    if (hitCount < minCount) continue;
    const consistency = hitCount / group.total;
    if (consistency < minConsistency) continue;

    const keyword = group.key;
    if (dismissed.has(keyword) || dismissed.has(`${keyword}|${categoryId}`)) continue;

    if (enabledRules.some((rule) => ruleCoversCandidate(rule, keyword, group.samples))) {
      continue;
    }

    const typeTotal = [...group.typeCounts.values()].reduce((sum, count) => sum + count, 0);
    let matchType: TransactionType | null = null;
    if (typeTotal > 0) {
      const [topType, topTypeCount] = [...group.typeCounts.entries()].sort((a, b) => b[1] - a[1])[0]!;
      if (topTypeCount / typeTotal >= minConsistency) matchType = topType;
    }

    candidates.push({
      keyword,
      matchType,
      categoryId,
      hitCount,
      consistency: Math.round(consistency * 1000) / 1000,
    });
  }

  candidates.sort((a, b) => {
    if (b.hitCount !== a.hitCount) return b.hitCount - a.hitCount;
    if (b.consistency !== a.consistency) return b.consistency - a.consistency;
    return a.keyword < b.keyword ? -1 : a.keyword > b.keyword ? 1 : 0;
  });
  return candidates;
}
