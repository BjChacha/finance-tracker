import { desc, eq, sql } from 'drizzle-orm';
import { asyncDb } from '@/db/async-query';
import { db } from '@/db/client';
import { categorizationRules, categories, transactions } from '@/db/schema';
import { getSetting, setSetting } from '@/db/settings';
import type { MatchableRule } from '@/features/rules/model';
import { getSuggestionCorrections } from '@/features/rules/stats';
import { dayjs } from '@/lib/date';
import {
  buildCalibration,
  discoverRuleCandidates,
  type RuleCandidate,
  type RuleCandidateTx,
} from './calibration';
import {
  BASELINE_VERSION,
  BASELINE_WINDOW_DAYS,
  buildBaseline,
  clampAutoSelectMinScore,
  DEFAULT_CALIBRATION,
  shouldRebuild,
  type Baseline,
  type BaselineRow,
  type StoredBaseline,
  type SuggestionCalibration,
  type TxSignature,
} from './model';

const BASELINE_KEY = 'suggest.baseline';
export const CALIBRATION_KEY = 'suggest.calibration.v1';
export const RULE_CANDIDATES_KEY = 'rules.candidates.v1';
export const DISMISSED_RULE_CANDIDATES_KEY = 'rules.dismissedSuggestions.v1';
/** 重建时最多回看的交易行数,防御超大数据量 */
const MAX_BASELINE_ROWS = 5000;
/** 规则候选扫描窗口与行数上限 */
const RULE_DISCOVERY_WINDOW_DAYS = 180;
const MAX_RULE_DISCOVERY_ROWS = 2000;
const MAX_DISMISSED_RULE_CANDIDATES = 200;

export type RuleCandidateListItem = RuleCandidate & {
  /** 由 category 表补齐，UI 展示用 */
  categoryName?: string;
};

/* ---------------------------------- 基线 ---------------------------------- */

/** Any transaction change invalidates the shared category/account baseline. */
async function txSignature(): Promise<TxSignature> {
  const [row] = await asyncDb
    .select({
      count: sql<number>`COUNT(*)`.mapWith(Number),
      maxUpdatedAt: sql<number>`COALESCE(MAX(${transactions.updatedAt}), 0)`.mapWith(Number),
    })
    .from(transactions);
  return row ?? { count: 0, maxUpdatedAt: 0 };
}

/** Fetch the minimal projection used by every suggestion target kind. */
async function fetchBaselineRows(): Promise<BaselineRow[]> {
  const sinceKey = dayjs().subtract(BASELINE_WINDOW_DAYS, 'day').format('YYYY-MM-DD');
  const rows = await asyncDb
    .select({
      type: transactions.type,
      categoryId: transactions.categoryId,
      accountId: transactions.accountId,
      toAccountId: transactions.toAccountId,
      amount: transactions.amount,
      amountBaseCents: transactions.amountBaseCents,
      currency: transactions.currency,
      date: transactions.date,
      dateKey: transactions.dateKey,
      note: transactions.note,
    })
    .from(transactions)
    .where(sql`${transactions.dateKey} >= ${sinceKey}`)
    .orderBy(desc(transactions.dateKey))
    .limit(MAX_BASELINE_ROWS);

  // 金额统一成本位币分（跨币种可比）；旧数据无本位币金额时退回原 amount
  return rows.map(({ amountBaseCents, ...row }) => ({
    ...row,
    note: row.note ?? '',
    amount: amountBaseCents > 0 ? amountBaseCents : row.amount,
  }));
}

/** 空基线（冷启动无缓存时立即返回，不做任何历史扫描） */
export function emptyBaseline(): Baseline {
  return buildBaseline([]);
}

function isUsableBaseline(value: unknown): value is Baseline {
  if (!value || typeof value !== 'object') return false;
  const baseline = value as Partial<Baseline>;
  return Boolean(
    baseline.entries &&
      baseline.accountEntries &&
      Array.isArray(baseline.transferPairs) &&
      Array.isArray(baseline.identityEntries),
  );
}

/** 兼容旧缓存（v4 无 noteTokenEntries）：归一化字段，不改变存储版本 */
function normalizeBaseline(raw: Baseline): Baseline {
  return {
    ...raw,
    v: BASELINE_VERSION,
    entries: {
      expense: raw.entries.expense ?? [],
      income: raw.entries.income ?? [],
      transfer: raw.entries.transfer ?? [],
    },
    accountEntries: {
      expense: raw.accountEntries.expense ?? [],
      income: raw.accountEntries.income ?? [],
    },
    transferPairs: raw.transferPairs ?? [],
    identityEntries: raw.identityEntries ?? [],
    noteTokenEntries: Array.isArray(raw.noteTokenEntries) ? raw.noteTokenEntries : [],
  };
}

function asStoredBaseline(raw: StoredBaseline | null): StoredBaseline | null {
  if (!raw || !raw.meta || !isUsableBaseline(raw.baseline)) return null;
  return raw;
}

/**
 * 立即读取已缓存的基线（即使略过期 / 旧版本也原样返回，保持热缓存）；
 * 只有真正冷启动（settings 里没有可用基线）才返回空基线，绝不扫描历史表。
 * 供 TransactionForm 的 suggestion hook 使用：打开表单零 DB 全表扫描。
 */
export async function readCachedBaseline(): Promise<Baseline> {
  const raw = await getSetting<StoredBaseline>(BASELINE_KEY);
  if (!raw || !isUsableBaseline(raw.baseline)) return emptyBaseline();
  return normalizeBaseline(raw.baseline);
}

/**
 * 按需重建基线（后台/空闲执行）：存储有效且交易签名未变时直接返回，
 * 否则从近 6 个月交易重建并写回 settings（幂等）。
 */
export async function rebuildBaselineIfNeeded(): Promise<Baseline> {
  const [raw, sig] = await Promise.all([getSetting<StoredBaseline>(BASELINE_KEY), txSignature()]);
  const stored = asStoredBaseline(raw);
  if (stored !== null && !shouldRebuild(stored, sig)) {
    return normalizeBaseline(stored.baseline);
  }

  const baseline = buildBaseline(await fetchBaselineRows());
  await setSetting(BASELINE_KEY, {
    baseline,
    meta: { builtAt: Date.now(), txCount: sig.count, maxUpdatedAt: sig.maxUpdatedAt },
  } satisfies StoredBaseline);
  return baseline;
}

/** 兼容旧调用点（自然语言识别等）：等同于按需重建 */
export async function ensureBaseline(): Promise<Baseline> {
  return rebuildBaselineIfNeeded();
}

/* ---------------------------------- 校准 ---------------------------------- */

function normalizeCalibration(
  raw: Partial<SuggestionCalibration> | null | undefined,
): SuggestionCalibration {
  const weights: Record<string, number> = {};
  if (raw?.correctionWeights && typeof raw.correctionWeights === 'object') {
    for (const [key, value] of Object.entries(raw.correctionWeights)) {
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        weights[key] = Math.min(2, Math.max(0.25, value));
      }
    }
  }
  return {
    autoSelectMinScore: clampAutoSelectMinScore(raw?.autoSelectMinScore),
    correctionWeights: weights,
  };
}

/** 读取校准参数；缺失或损坏时回退默认阈值 0.35 / 无纠偏 */
export async function readCalibration(): Promise<SuggestionCalibration> {
  const raw = await getSetting<Partial<SuggestionCalibration>>(CALIBRATION_KEY);
  if (!raw) return DEFAULT_CALIBRATION;
  return normalizeCalibration(raw);
}

export async function writeCalibration(
  calibration: SuggestionCalibration,
): Promise<SuggestionCalibration> {
  const normalized = normalizeCalibration(calibration);
  await setSetting(CALIBRATION_KEY, normalized);
  return normalized;
}

/** 从纠偏事件重算并持久化校准参数 */
export async function refreshCalibration(): Promise<SuggestionCalibration> {
  const events = await getSuggestionCorrections();
  const calibration = buildCalibration(events);
  await setSetting(CALIBRATION_KEY, calibration);
  return calibration;
}

/* -------------------------------- 规则候选 -------------------------------- */

async function fetchRuleDiscoveryRows(): Promise<RuleCandidateTx[]> {
  const sinceKey = dayjs()
    .subtract(RULE_DISCOVERY_WINDOW_DAYS, 'day')
    .format('YYYY-MM-DD');
  const rows = await asyncDb
    .select({
      type: transactions.type,
      categoryId: transactions.categoryId,
      note: transactions.note,
      amount: transactions.amount,
      dateKey: transactions.dateKey,
    })
    .from(transactions)
    .where(sql`${transactions.dateKey} >= ${sinceKey}`)
    .orderBy(desc(transactions.dateKey))
    .limit(MAX_RULE_DISCOVERY_ROWS);
  return rows.map((row) => ({
    type: row.type,
    categoryId: row.categoryId,
    note: row.note ?? '',
    amount: row.amount,
    dateKey: row.dateKey,
  }));
}

async function listEnabledRulesForDiscovery(): Promise<MatchableRule[]> {
  const rows = await asyncDb
    .select({
      enabled: categorizationRules.enabled,
      keyword: categorizationRules.keyword,
      matchType: categorizationRules.matchType,
      amountMin: categorizationRules.amountMin,
      amountMax: categorizationRules.amountMax,
    })
    .from(categorizationRules)
    .where(eq(categorizationRules.enabled, 1));
  return rows.map((row) => ({
    enabled: row.enabled ?? 1,
    keyword: row.keyword,
    matchType: row.matchType ?? null,
    amountMin: row.amountMin ?? null,
    amountMax: row.amountMax ?? null,
  }));
}

export async function getDismissedRuleCandidates(): Promise<string[]> {
  const stored = await getSetting<unknown>(DISMISSED_RULE_CANDIDATES_KEY);
  if (!Array.isArray(stored)) return [];
  return stored
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .map((value) => value.trim().toLowerCase());
}

/** 忽略一个规则候选：持久化到 settings，后续发现/展示都过滤 */
export async function dismissRuleCandidate(keyword: string): Promise<void> {
  const normalized = keyword.trim().toLowerCase();
  if (!normalized) return;
  const current = await getDismissedRuleCandidates();
  if (current.includes(normalized)) return;
  await setSetting(
    DISMISSED_RULE_CANDIDATES_KEY,
    [...current, normalized].slice(-MAX_DISMISSED_RULE_CANDIDATES),
  );
}

function ruleCoversKeyword(rule: MatchableRule, candidate: RuleCandidate): boolean {
  const ruleKeyword = rule.keyword.trim().toLowerCase();
  if (!ruleKeyword) return false;
  if (
    rule.matchType !== null &&
    candidate.matchType !== null &&
    rule.matchType !== candidate.matchType
  ) {
    return false;
  }
  const keyword = candidate.keyword.trim().toLowerCase();
  return keyword.includes(ruleKeyword) || ruleKeyword.includes(keyword);
}

/**
 * 读取已发现的规则候选（轻量：只读 settings + 现有规则过滤），
 * 已忽略 / 已被启用规则覆盖（如刚采纳）的不再展示。
 */
export async function listRuleCandidates(): Promise<RuleCandidateListItem[]> {
  const [stored, dismissed, rules] = await Promise.all([
    getSetting<RuleCandidateListItem[]>(RULE_CANDIDATES_KEY),
    getDismissedRuleCandidates(),
    listEnabledRulesForDiscovery(),
  ]);
  if (!Array.isArray(stored)) return [];
  const dismissedSet = new Set(dismissed);
  return stored.filter((candidate) => {
    if (!candidate || typeof candidate.keyword !== 'string' || !candidate.keyword.trim()) {
      return false;
    }
    const keyword = candidate.keyword.trim().toLowerCase();
    if (dismissedSet.has(keyword) || dismissedSet.has(`${keyword}|${candidate.categoryId}`)) {
      return false;
    }
    if (rules.some((rule) => ruleCoversKeyword(rule, candidate))) return false;
    return true;
  });
}

/** 扫描近期交易 + 纠偏事件，重新发现并持久化规则候选（空闲任务） */
export async function refreshRuleCandidates(): Promise<RuleCandidateListItem[]> {
  const [txRows, rules, dismissed, corrections, categoryRows] = await Promise.all([
    fetchRuleDiscoveryRows(),
    listEnabledRulesForDiscovery(),
    getDismissedRuleCandidates(),
    getSuggestionCorrections(),
    asyncDb.select({ id: categories.id, name: categories.name }).from(categories),
  ]);
  const discovered = discoverRuleCandidates({
    transactions: txRows,
    corrections,
    rules,
    dismissed,
  });
  const names = new Map(categoryRows.map((row) => [row.id, row.name]));
  const enriched: RuleCandidateListItem[] = discovered.map((candidate) => ({
    ...candidate,
    categoryName: names.get(candidate.categoryId),
  }));
  await setSetting(RULE_CANDIDATES_KEY, enriched);
  return enriched;
}
