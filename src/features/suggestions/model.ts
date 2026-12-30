/**
 * Amount-based transaction suggestions.
 *
 * A baseline stores deduplicated amount statistics for categories, accounts,
 * and directed transfer account pairs. All target kinds share the same scoring
 * kernel so their confidence thresholds stay aligned.
 */

export const BASELINE_VERSION = 4;
export const BASELINE_WINDOW_DAYS = 183;
export const MAX_AMOUNTS_PER_TARGET = 40;
export const SIGMA = 0.18;
export const EXACT_BONUS = 3;
export const RECENCY_HALF_LIFE_DAYS = 45;
export const AUTO_SELECT_MIN_SCORE = 0.35;
export const CANDIDATE_MIN_SCORE = 0.15;

export type SuggestType = 'expense' | 'income';
export type SuggestTransactionType = SuggestType | 'transfer';
export type CategorySuggestType = SuggestTransactionType;

export type BaselineRow = {
  type: SuggestTransactionType;
  categoryId: string | null;
  accountId: string;
  toAccountId: string | null;
  /** 本位币分：取 transactions.amountBaseCents；<=0 时退回原 amount */
  amount: number;
  /** 交易币种（CNY/PEN/...） */
  currency: string;
  dateKey: string;
  /** Unix 毫秒 transactions.date */
  date: number;
};

export type AmountStat = { cents: number; count: number; lastDateKey: string };

export type TimeStats = {
  hours: number[]; // length 24
  weekdays: number[]; // length 7 (0=Sunday)
  currencies: Record<string, number>;
};

export type TargetStats = {
  count: number;
  amounts: AmountStat[];
  lastDateKey: string;
} & TimeStats;

export type BaselineEntry = TargetStats & {
  categoryId: string;
};

export type AccountBaselineEntry = TargetStats & {
  accountId: string;
};

export type TransferPairBaselineEntry = TargetStats & {
  accountId: string;
  toAccountId: string;
};

export type IdentityBaselineEntry = TargetStats & {
  type: SuggestTransactionType;
  categoryId: string | null;
  accountId: string;
  toAccountId: string | null;
};

export type TransferPairScore = {
  accountId: string;
  toAccountId: string;
  score: number;
};

export type Baseline = {
  v: typeof BASELINE_VERSION;
  entries: Record<CategorySuggestType, BaselineEntry[]>;
  accountEntries: Record<SuggestType, AccountBaselineEntry[]>;
  transferPairs: TransferPairBaselineEntry[];
  identityEntries: IdentityBaselineEntry[];
};

export type TxSignature = { count: number; maxUpdatedAt: number };

export type StoredBaseline = {
  baseline: Baseline;
  meta: { builtAt: number; txCount: number; maxUpdatedAt: number };
};

type IdentityTarget = Omit<IdentityBaselineEntry, keyof TargetStats>;

type Aggregate<TTarget extends object> = {
  target: TTarget;
  count: number;
  amounts: Map<number, AmountStat>;
  lastDateKey: string;
  hours: number[];
  weekdays: number[];
  currencies: Record<string, number>;
};

function addRow<TTarget extends object>(
  aggregates: Map<string, Aggregate<TTarget>>,
  key: string,
  target: TTarget,
  row: Pick<BaselineRow, 'amount' | 'dateKey' | 'date' | 'currency'>,
): void {
  let aggregate = aggregates.get(key);
  if (!aggregate) {
    aggregate = {
      target,
      count: 0,
      amounts: new Map(),
      lastDateKey: row.dateKey,
      hours: new Array<number>(24).fill(0),
      weekdays: new Array<number>(7).fill(0),
      currencies: {},
    };
    aggregates.set(key, aggregate);
  }

  aggregate.count += 1;
  if (row.dateKey > aggregate.lastDateKey) aggregate.lastDateKey = row.dateKey;

  // 用交易本地时区的 hour/weekday 统计时段规律
  const date = new Date(row.date);
  if (!Number.isNaN(date.getTime())) {
    aggregate.hours[date.getHours()] += 1;
    aggregate.weekdays[date.getDay()] += 1;
  }
  if (row.currency) {
    aggregate.currencies[row.currency] = (aggregate.currencies[row.currency] ?? 0) + 1;
  }

  const stat = aggregate.amounts.get(row.amount);
  if (!stat) {
    aggregate.amounts.set(row.amount, {
      cents: row.amount,
      count: 1,
      lastDateKey: row.dateKey,
    });
    return;
  }

  stat.count += 1;
  if (row.dateKey > stat.lastDateKey) stat.lastDateKey = row.dateKey;
}

function finalize<TTarget extends object>(
  aggregates: Map<string, Aggregate<TTarget>>,
): Array<TTarget & TargetStats> {
  return [...aggregates.values()].map((aggregate) => ({
    ...aggregate.target,
    count: aggregate.count,
    lastDateKey: aggregate.lastDateKey,
    hours: aggregate.hours,
    weekdays: aggregate.weekdays,
    currencies: { ...aggregate.currencies },
    amounts: [...aggregate.amounts.values()]
      .sort((a, b) => b.count - a.count || (a.lastDateKey < b.lastDateKey ? 1 : -1))
      .slice(0, MAX_AMOUNTS_PER_TARGET),
  }));
}

export function buildBaseline(rows: BaselineRow[]): Baseline {
  const categoryAggregates: Record<
    CategorySuggestType,
    Map<string, Aggregate<{ categoryId: string }>>
  > = {
    expense: new Map(),
    income: new Map(),
    transfer: new Map(),
  };
  const accountAggregates: Record<SuggestType, Map<string, Aggregate<{ accountId: string }>>> = {
    expense: new Map(),
    income: new Map(),
  };
  const transferPairAggregates = new Map<
    string,
    Aggregate<{ accountId: string; toAccountId: string }>
  >();
  const identityAggregates = new Map<string, Aggregate<IdentityTarget>>();

  for (const row of rows) {
    if (row.categoryId) {
      // 身份组：expense/income 按 type+分类+账户；transfer 额外带 toAccountId
      const identityKey =
        row.type === 'transfer'
          ? `${row.type}\u0000${row.categoryId}\u0000${row.accountId}\u0000${row.toAccountId ?? ''}`
          : `${row.type}\u0000${row.categoryId}\u0000${row.accountId}`;
      addRow(
        identityAggregates,
        identityKey,
        {
          type: row.type,
          categoryId: row.categoryId,
          accountId: row.accountId,
          toAccountId: row.type === 'transfer' ? row.toAccountId : null,
        },
        row,
      );

      addRow(
        categoryAggregates[row.type],
        row.categoryId,
        { categoryId: row.categoryId },
        row,
      );
    }

    if (row.type === 'transfer') {
      if (!row.toAccountId || row.toAccountId === row.accountId) continue;
      const pairKey = `${row.accountId}\u0000${row.toAccountId}`;
      addRow(
        transferPairAggregates,
        pairKey,
        { accountId: row.accountId, toAccountId: row.toAccountId },
        row,
      );
      continue;
    }

    addRow(accountAggregates[row.type], row.accountId, { accountId: row.accountId }, row);
  }

  return {
    v: BASELINE_VERSION,
    entries: {
      expense: finalize(categoryAggregates.expense),
      income: finalize(categoryAggregates.income),
      transfer: finalize(categoryAggregates.transfer),
    },
    accountEntries: {
      expense: finalize(accountAggregates.expense),
      income: finalize(accountAggregates.income),
    },
    transferPairs: finalize(transferPairAggregates),
    identityEntries: finalize(identityAggregates),
  };
}

function daysAgo(dateKey: string, today: string): number {
  const diff = (Date.parse(today) - Date.parse(dateKey)) / 86_400_000;
  return Math.max(0, diff);
}

function scoreEntry(entry: TargetStats, amountCents: number, today: string): number {
  let score = 0;
  for (const { cents, count, lastDateKey } of entry.amounts) {
    if (cents <= 0) continue;
    const kernel =
      cents === amountCents
        ? EXACT_BONUS
        : Math.exp(-((Math.log(cents / amountCents) ** 2) / (2 * SIGMA * SIGMA)));
    const recency = 0.5 ** (daysAgo(lastDateKey, today) / RECENCY_HALF_LIFE_DAYS);
    score += kernel * (1 + Math.log(count)) * recency;
  }
  return score;
}

function scoreTargets<TEntry extends TargetStats>(
  entries: TEntry[],
  targetId: (entry: TEntry) => string,
  amountCents: number,
  today: string,
): Map<string, number> {
  const result = new Map<string, number>();
  if (amountCents <= 0) return result;

  const scored = entries
    .map((entry) => ({ id: targetId(entry), score: scoreEntry(entry, amountCents, today) }))
    .filter(({ score }) => score >= CANDIDATE_MIN_SCORE)
    .sort((a, b) => b.score - a.score);

  for (const { id, score } of scored) result.set(id, score);
  return result;
}

export function scoreCategories(
  baseline: Baseline,
  type: CategorySuggestType,
  amountCents: number,
  today: string,
): Map<string, number> {
  return scoreTargets(baseline.entries[type], (entry) => entry.categoryId, amountCents, today);
}

export function scoreAccounts(
  baseline: Baseline,
  type: SuggestType,
  amountCents: number,
  today: string,
): Map<string, number> {
  return scoreTargets(
    baseline.accountEntries[type],
    (entry) => entry.accountId,
    amountCents,
    today,
  );
}

export function scoreTransferPairs(
  baseline: Baseline,
  amountCents: number,
  today: string,
): TransferPairScore[] {
  if (amountCents <= 0) return [];
  return baseline.transferPairs
    .map((entry) => ({
      accountId: entry.accountId,
      toAccountId: entry.toAccountId,
      score: scoreEntry(entry, amountCents, today),
    }))
    .filter(({ score }) => score >= CANDIDATE_MIN_SCORE)
    .sort((a, b) => b.score - a.score);
}

type ChildLike = { id: string };
type NodeLike = { id: string; children: ChildLike[] };

function partitionByScore<T extends { id: string }>(
  items: T[],
  scoreOf: (item: T) => number | undefined,
): T[] {
  const hit: { item: T; score: number; index: number }[] = [];
  const rest: T[] = [];
  items.forEach((item, index) => {
    const score = scoreOf(item);
    if (score !== undefined) hit.push({ item, score, index });
    else rest.push(item);
  });
  hit.sort((a, b) => b.score - a.score || a.index - b.index);
  return [...hit.map(({ item }) => item), ...rest];
}

export function orderByScore<T extends { id: string }>(
  items: T[],
  scores: ReadonlyMap<string, number>,
): T[] {
  if (scores.size === 0) return items;
  return partitionByScore(items, (item) => scores.get(item.id));
}

export function pickAutoSelectId<T extends { id: string }>(
  items: T[],
  scores: ReadonlyMap<string, number>,
): string | null {
  let bestId: string | null = null;
  let bestScore = -Infinity;
  for (const item of items) {
    const score = scores.get(item.id);
    if (score !== undefined && score > bestScore) {
      bestId = item.id;
      bestScore = score;
    }
  }
  return bestScore >= AUTO_SELECT_MIN_SCORE ? bestId : null;
}

export function pickAutoSelect<T extends NodeLike>(
  tree: T[],
  scores: ReadonlyMap<string, number>,
): { categoryId: string; expandParentId: string | null } | null {
  let best: { categoryId: string; expandParentId: string | null; score: number } | null = null;

  const consider = (categoryId: string, expandParentId: string | null) => {
    const score = scores.get(categoryId);
    if (score === undefined) return;
    if (best === null || score > best.score) best = { categoryId, expandParentId, score };
  };

  for (const parent of tree) {
    consider(parent.id, parent.children.length > 0 ? parent.id : null);
    for (const child of parent.children) consider(child.id, parent.id);
  }

  if (best === null) return null;
  const { categoryId, expandParentId, score } = best;
  return score >= AUTO_SELECT_MIN_SCORE ? { categoryId, expandParentId } : null;
}

export function transferSourceScores(
  pairs: readonly TransferPairScore[],
): Map<string, number> {
  const result = new Map<string, number>();
  for (const pair of pairs) {
    const current = result.get(pair.accountId);
    if (current === undefined || pair.score > current) result.set(pair.accountId, pair.score);
  }
  return result;
}

export function transferDestinationScores(
  pairs: readonly TransferPairScore[],
  accountId: string | null,
): Map<string, number> {
  const result = new Map<string, number>();
  if (!accountId) return result;
  for (const pair of pairs) {
    if (pair.accountId === accountId) result.set(pair.toAccountId, pair.score);
  }
  return result;
}

export function pickAutoSelectTransferPair(
  pairs: readonly TransferPairScore[],
  validAccountIds: ReadonlySet<string>,
): TransferPairScore | null {
  for (const pair of pairs) {
    if (pair.score < AUTO_SELECT_MIN_SCORE) return null;
    if (
      pair.accountId !== pair.toAccountId &&
      validAccountIds.has(pair.accountId) &&
      validAccountIds.has(pair.toAccountId)
    ) {
      return pair;
    }
  }
  return null;
}

export type SuggestionSource = 'statistics' | 'recent' | 'none';

export type TransactionSuggestionInput = {
  /** null = 类型也待预测；否则固定在该类型内 */
  type: SuggestTransactionType | null;
  amountBaseCents: number;
  currency: string;
  today: string; // YYYY-MM-DD，用于最近/衰减
  hour: number; // 0-23，交易/当前本地小时
  weekday: number; // 0-6，0=Sunday
  /** 已确定的字段：传入时结果原样返回该值，不重新预测 */
  fixed?: { categoryId?: string | null; accountId?: string | null; toAccountId?: string | null };
  /** 只允许的候选 ID（过滤归档/删除目标）；缺省不限制 */
  allowed?: { categoryIds?: ReadonlySet<string>; accountIds?: ReadonlySet<string> };
};

export type TransactionSuggestion = {
  type: SuggestTransactionType;
  categoryId: string | null;
  accountId: string | null;
  toAccountId: string | null;
  typeSource: SuggestionSource;
  categorySource: SuggestionSource;
  accountSource: SuggestionSource;
  toAccountSource: SuggestionSource;
  /** 归一化 0..1；选中的目标（含最近兜底）得分为 1，供现有 orderByScore/pickAutoSelect 复用 */
  categoryScores: ReadonlyMap<string, number>;
  accountScores: ReadonlyMap<string, number>;
  transferPairs: readonly TransferPairScore[];
};

/** 最近常用兜底窗口（天） */
const RECENT_FALLBACK_DAYS = 30;
/** 时段软权重：±2 小时窗口与平滑常数 */
const TIME_HOUR_WINDOW = 2;
const TIME_SMOOTHING = 1;
/** 时段/币种统计样本过少时软权重退化为 1 */
const TIME_MIN_SAMPLES = 2;
const CURRENCY_SMOOTHING = 0.5;
/** 常用度先验权重（小于相似度证据门槛） */
const PRIOR_WEIGHT = 0.1;
/** 联合身份组相对次优组的优势倍数，用于判断是否足够置信 */
const IDENTITY_DOMINANCE = 1.1;

type SuggestionScoreContext = {
  amountCents: number;
  currency: string;
  today: string;
  hour: number;
  weekday: number;
};

type FixedFields = {
  categoryId: string | null | undefined;
  accountId: string | null | undefined;
  toAccountId: string | null | undefined;
};

type AllowedFilters = TransactionSuggestionInput['allowed'];

type PickedField = {
  value: string | null;
  source: SuggestionSource;
  pending: boolean;
};

function hourSoftWeight(entry: TimeStats, hour: number): number {
  const total = entry.hours.reduce((sum, count) => sum + count, 0);
  if (total < TIME_MIN_SAMPLES) return 1;
  let hits = 0;
  for (let offset = -TIME_HOUR_WINDOW; offset <= TIME_HOUR_WINDOW; offset += 1) {
    const index = (((Math.trunc(hour) + offset) % 24) + 24) % 24;
    hits += entry.hours[index] ?? 0;
  }
  const observed = hits / total;
  const uniform = (TIME_HOUR_WINDOW * 2 + 1) / 24;
  return (observed + TIME_SMOOTHING) / (uniform + TIME_SMOOTHING);
}

function weekdaySoftWeight(entry: TimeStats, weekday: number): number {
  const total = entry.weekdays.reduce((sum, count) => sum + count, 0);
  if (total < TIME_MIN_SAMPLES) return 1;
  const weekend = weekday === 0 || weekday === 6;
  let hits = 0;
  if (weekend) {
    hits = (entry.weekdays[0] ?? 0) + (entry.weekdays[6] ?? 0);
  } else {
    for (let day = 1; day <= 5; day += 1) hits += entry.weekdays[day] ?? 0;
  }
  const observed = hits / total;
  const uniform = weekend ? 2 / 7 : 5 / 7;
  return (observed + TIME_SMOOTHING) / (uniform + TIME_SMOOTHING);
}

function currencySoftWeight(entry: TimeStats, currency: string): number {
  const total = Object.values(entry.currencies).reduce((sum, count) => sum + count, 0);
  if (total === 0) return 1;
  const matches = entry.currencies[currency] ?? 0;
  return (2 * (matches + CURRENCY_SMOOTHING)) / (total + 2 * CURRENCY_SMOOTHING);
}

function recentAmountCount(entry: TargetStats, today: string): number {
  let count = 0;
  for (const amount of entry.amounts) {
    if (daysAgo(amount.lastDateKey, today) <= RECENT_FALLBACK_DAYS) count += amount.count;
  }
  return count;
}

function suggestionEntryScore(entry: TargetStats, ctx: SuggestionScoreContext): number {
  if (ctx.amountCents <= 0) return 0;
  let score = 0;
  for (const { cents, count, lastDateKey } of entry.amounts) {
    if (cents <= 0) continue;
    const kernel =
      cents === ctx.amountCents
        ? EXACT_BONUS
        : Math.exp(-((Math.log(cents / ctx.amountCents) ** 2) / (2 * SIGMA * SIGMA)));
    const recency = 0.5 ** (daysAgo(lastDateKey, ctx.today) / RECENCY_HALF_LIFE_DAYS);
    score += kernel * (1 + Math.log(count)) * recency;
  }
  if (score <= 0) return 0;
  return (
    score *
    hourSoftWeight(entry, ctx.hour) *
    weekdaySoftWeight(entry, ctx.weekday) *
    currencySoftWeight(entry, ctx.currency)
  );
}

function scoresWithPrior<TEntry extends TargetStats>(
  entries: TEntry[],
  ctx: SuggestionScoreContext,
): number[] {
  if (ctx.amountCents <= 0) return entries.map(() => 0);
  const recents = entries.map((entry) => recentAmountCount(entry, ctx.today));
  const totalRecent = recents.reduce((sum, count) => sum + count, 0);
  return entries.map((entry, index) => {
    const evidence = suggestionEntryScore(entry, ctx);
    const prior =
      totalRecent > 0 ? PRIOR_WEIGHT * ((recents[index] ?? 0) / totalRecent) : 0;
    return evidence + prior;
  });
}

function rawMapFromEntries<TEntry extends TargetStats>(
  entries: TEntry[],
  idOf: (entry: TEntry) => string,
  ctx: SuggestionScoreContext,
): Map<string, number> {
  const scores = scoresWithPrior(entries, ctx);
  const map = new Map<string, number>();
  entries.forEach((entry, index) => {
    const id = idOf(entry);
    const score = scores[index] ?? 0;
    const current = map.get(id);
    if (current === undefined || score > current) map.set(id, score);
  });
  return map;
}

function groupedIdentityScores(
  entries: IdentityBaselineEntry[],
  idOf: (entry: IdentityBaselineEntry) => string | null,
  ctx: SuggestionScoreContext,
): Map<string, number> {
  const scores = scoresWithPrior(entries, ctx);
  const map = new Map<string, number>();
  entries.forEach((entry, index) => {
    const id = idOf(entry);
    if (id === null) return;
    map.set(id, (map.get(id) ?? 0) + (scores[index] ?? 0));
  });
  return map;
}

function pickConfidentTarget(scores: ReadonlyMap<string, number>): string | null {
  let bestId: string | null = null;
  let best = 0;
  for (const [id, score] of scores) {
    if (score > best) {
      best = score;
      bestId = id;
    }
  }
  return bestId !== null && best >= AUTO_SELECT_MIN_SCORE ? bestId : null;
}

function isValidIdentityEntry(entry: IdentityBaselineEntry): boolean {
  if (entry.type !== 'transfer') return true;
  return entry.toAccountId !== null && entry.toAccountId !== entry.accountId;
}

function matchesFixedFields(entry: IdentityBaselineEntry, fixed: FixedFields): boolean {
  if (
    fixed.categoryId !== undefined &&
    fixed.categoryId !== null &&
    entry.categoryId !== fixed.categoryId
  ) {
    return false;
  }
  if (
    fixed.accountId !== undefined &&
    fixed.accountId !== null &&
    entry.accountId !== fixed.accountId
  ) {
    return false;
  }
  if (
    fixed.toAccountId !== undefined &&
    fixed.toAccountId !== null &&
    entry.type === 'transfer' &&
    entry.toAccountId !== fixed.toAccountId
  ) {
    return false;
  }
  return true;
}

function identityAllowed(entry: IdentityBaselineEntry, allowed: AllowedFilters): boolean {
  if (!isValidIdentityEntry(entry)) return false;
  if (allowed?.categoryIds) {
    if (entry.categoryId === null || !allowed.categoryIds.has(entry.categoryId)) return false;
  }
  if (allowed?.accountIds) {
    if (!allowed.accountIds.has(entry.accountId)) return false;
    if (
      entry.type === 'transfer' &&
      (entry.toAccountId === null || !allowed.accountIds.has(entry.toAccountId))
    ) {
      return false;
    }
  }
  return true;
}

function identityCandidates(
  baseline: Baseline,
  type: SuggestTransactionType | null | undefined,
  allowed: AllowedFilters,
  fixed: FixedFields,
): IdentityBaselineEntry[] {
  const entries = baseline.identityEntries ?? [];
  return entries.filter((entry) => {
    if (type !== null && type !== undefined && entry.type !== type) return false;
    if (!identityAllowed(entry, allowed)) return false;
    if (!matchesFixedFields(entry, fixed)) return false;
    return true;
  });
}

function categoryCandidates(
  baseline: Baseline,
  type: SuggestTransactionType,
  allowed: AllowedFilters,
): BaselineEntry[] {
  return (baseline.entries[type] ?? []).filter(
    (entry) => !allowed?.categoryIds || allowed.categoryIds.has(entry.categoryId),
  );
}

function accountCandidates(
  baseline: Baseline,
  type: SuggestType,
  allowed: AllowedFilters,
): AccountBaselineEntry[] {
  return (baseline.accountEntries[type] ?? []).filter(
    (entry) => !allowed?.accountIds || allowed.accountIds.has(entry.accountId),
  );
}

function transferPairCandidates(
  baseline: Baseline,
  allowed: AllowedFilters,
  fixed: FixedFields,
): TransferPairBaselineEntry[] {
  return (baseline.transferPairs ?? []).filter((entry) => {
    if (entry.accountId === entry.toAccountId) return false;
    if (
      allowed?.accountIds &&
      (!allowed.accountIds.has(entry.accountId) || !allowed.accountIds.has(entry.toAccountId))
    ) {
      return false;
    }
    if (
      fixed.accountId !== undefined &&
      fixed.accountId !== null &&
      entry.accountId !== fixed.accountId
    ) {
      return false;
    }
    if (
      fixed.toAccountId !== undefined &&
      fixed.toAccountId !== null &&
      entry.toAccountId !== fixed.toAccountId
    ) {
      return false;
    }
    return true;
  });
}

function scorePairCandidates(
  entries: TransferPairBaselineEntry[],
  ctx: SuggestionScoreContext,
): TransferPairScore[] {
  const scores = scoresWithPrior(entries, ctx);
  return entries
    .map((entry, index) => ({
      accountId: entry.accountId,
      toAccountId: entry.toAccountId,
      score: scores[index] ?? 0,
    }))
    .filter((pair) => pair.score > 0)
    .sort((a, b) => b.score - a.score);
}

function pairScoresFromIdentity(
  entries: IdentityBaselineEntry[],
  ctx: SuggestionScoreContext,
): TransferPairScore[] {
  const valid = entries.filter(
    (entry) =>
      entry.type === 'transfer' && isValidIdentityEntry(entry) && entry.toAccountId !== null,
  );
  const scores = scoresWithPrior(valid, ctx);
  const map = new Map<string, TransferPairScore>();
  valid.forEach((entry, index) => {
    const toAccountId = entry.toAccountId;
    if (!toAccountId) return;
    const key = `${entry.accountId}\u0000${toAccountId}`;
    const score = scores[index] ?? 0;
    const existing = map.get(key);
    if (existing) {
      existing.score += score;
    } else {
      map.set(key, { accountId: entry.accountId, toAccountId, score });
    }
  });
  return [...map.values()].filter((pair) => pair.score > 0).sort((a, b) => b.score - a.score);
}

function categoryRawScores(
  baseline: Baseline,
  type: SuggestTransactionType,
  ctx: SuggestionScoreContext,
  fixed: FixedFields,
  allowed: AllowedFilters,
): Map<string, number> {
  const marginal = rawMapFromEntries(
    categoryCandidates(baseline, type, allowed),
    (entry) => entry.categoryId,
    ctx,
  );
  if (fixed.categoryId !== undefined) return marginal;
  const useConditional =
    (fixed.accountId !== undefined && fixed.accountId !== null) ||
    (type === 'transfer' && fixed.toAccountId !== undefined && fixed.toAccountId !== null);
  if (!useConditional) return marginal;
  const identities = identityCandidates(baseline, type, allowed, fixed);
  const conditional = groupedIdentityScores(identities, (entry) => entry.categoryId, ctx);
  return pickConfidentTarget(conditional) !== null ? conditional : marginal;
}

function accountRawScores(
  baseline: Baseline,
  type: SuggestType,
  ctx: SuggestionScoreContext,
  fixed: FixedFields,
  allowed: AllowedFilters,
): Map<string, number> {
  const marginal = rawMapFromEntries(
    accountCandidates(baseline, type, allowed),
    (entry) => entry.accountId,
    ctx,
  );
  if (fixed.accountId !== undefined) return marginal;
  if (fixed.categoryId === undefined || fixed.categoryId === null) return marginal;
  const identities = identityCandidates(baseline, type, allowed, fixed);
  const conditional = groupedIdentityScores(identities, (entry) => entry.accountId, ctx);
  return pickConfidentTarget(conditional) !== null ? conditional : marginal;
}

function pairRawScores(
  baseline: Baseline,
  ctx: SuggestionScoreContext,
  fixed: FixedFields,
  allowed: AllowedFilters,
): TransferPairScore[] {
  const global = scorePairCandidates(transferPairCandidates(baseline, allowed, fixed), ctx);
  if (fixed.categoryId !== undefined && fixed.categoryId !== null) {
    const identities = identityCandidates(baseline, 'transfer', allowed, fixed);
    const conditional = pairScoresFromIdentity(identities, ctx);
    if (conditional.length > 0 && (conditional[0]?.score ?? 0) >= AUTO_SELECT_MIN_SCORE) {
      return conditional;
    }
  }
  return global;
}

function pickConfidentIdentity(
  entries: IdentityBaselineEntry[],
  ctx: SuggestionScoreContext,
): IdentityBaselineEntry | null {
  if (entries.length === 0) return null;
  const scores = scoresWithPrior(entries, ctx);
  let bestIndex = 0;
  for (let index = 1; index < scores.length; index += 1) {
    if ((scores[index] ?? 0) > (scores[bestIndex] ?? 0)) bestIndex = index;
  }
  const best = scores[bestIndex] ?? 0;
  if (best < AUTO_SELECT_MIN_SCORE) return null;
  for (let index = 0; index < scores.length; index += 1) {
    if (index !== bestIndex && (scores[index] ?? 0) * IDENTITY_DOMINANCE > best) return null;
  }
  return entries[bestIndex] ?? null;
}

function effectiveFixedFields(input: TransactionSuggestionInput): FixedFields {
  const allowed = input.allowed;
  let categoryId = input.fixed?.categoryId;
  let accountId = input.fixed?.accountId;
  let toAccountId = input.fixed?.toAccountId;
  if (
    categoryId !== undefined &&
    categoryId !== null &&
    allowed?.categoryIds &&
    !allowed.categoryIds.has(categoryId)
  ) {
    categoryId = undefined;
  }
  if (
    accountId !== undefined &&
    accountId !== null &&
    allowed?.accountIds &&
    !allowed.accountIds.has(accountId)
  ) {
    accountId = undefined;
  }
  if (
    toAccountId !== undefined &&
    toAccountId !== null &&
    allowed?.accountIds &&
    !allowed.accountIds.has(toAccountId)
  ) {
    toAccountId = undefined;
  }
  return { categoryId, accountId, toAccountId };
}

function initPickedField(
  fixedValue: string | null | undefined,
  pendingWhenUndefined: boolean,
): PickedField {
  if (fixedValue !== undefined) return { value: fixedValue, source: 'none', pending: false };
  return { value: null, source: 'none', pending: pendingWhenUndefined };
}

function selectWithinType(
  baseline: Baseline,
  type: SuggestTransactionType,
  ctx: SuggestionScoreContext,
  fixed: FixedFields,
  allowed: AllowedFilters,
): { category: PickedField; account: PickedField; toAccount: PickedField } {
  let category = initPickedField(fixed.categoryId, true);
  let account = initPickedField(fixed.accountId, true);
  let toAccount = initPickedField(fixed.toAccountId, type === 'transfer');

  const hasPending = () =>
    category.pending || account.pending || (type === 'transfer' && toAccount.pending);
  const hasNullFixed =
    fixed.categoryId === null ||
    fixed.accountId === null ||
    (type === 'transfer' && fixed.toAccountId === null);

  // 分类与账户都未固定（或只固定了其中一端）时，优先使用同一身份组的联合预测
  if (hasPending() && !hasNullFixed) {
    const entries = identityCandidates(baseline, type, allowed, fixed);
    const top = pickConfidentIdentity(entries, ctx);
    if (top) {
      if (category.pending) {
        category = {
          value: top.categoryId,
          source: top.categoryId !== null ? 'statistics' : 'none',
          pending: false,
        };
      }
      if (account.pending) {
        account = { value: top.accountId, source: 'statistics', pending: false };
      }
      if (type === 'transfer' && toAccount.pending) {
        toAccount = {
          value: top.toAccountId,
          source: top.toAccountId !== null ? 'statistics' : 'none',
          pending: false,
        };
      }
    }
  }

  if (category.pending) {
    const top = pickConfidentTarget(categoryRawScores(baseline, type, ctx, fixed, allowed));
    if (top !== null) category = { value: top, source: 'statistics', pending: false };
  }

  if (type !== 'transfer' && account.pending) {
    const top = pickConfidentTarget(accountRawScores(baseline, type, ctx, fixed, allowed));
    if (top !== null) account = { value: top, source: 'statistics', pending: false };
  }

  if (type === 'transfer' && (account.pending || toAccount.pending)) {
    if (!(fixed.accountId === null && toAccount.pending)) {
      const topPair = pairRawScores(baseline, ctx, fixed, allowed)[0];
      if (topPair && topPair.score >= AUTO_SELECT_MIN_SCORE) {
        if (account.pending) {
          account = { value: topPair.accountId, source: 'statistics', pending: false };
        }
        if (toAccount.pending) {
          toAccount = { value: topPair.toAccountId, source: 'statistics', pending: false };
        }
      }
    }
  }

  return { category, account, toAccount };
}

function pickFallbackGroup(
  baseline: Baseline,
  type: SuggestTransactionType | null,
  allowed: AllowedFilters,
  fixed: FixedFields,
  today: string,
): IdentityBaselineEntry | null {
  const constrained = identityCandidates(baseline, type, allowed, fixed);
  const candidates =
    constrained.length > 0
      ? constrained
      : identityCandidates(baseline, type, allowed, {
          categoryId: undefined,
          accountId: undefined,
          toAccountId: undefined,
        });
  if (candidates.length === 0) return null;

  const enriched = candidates.map((entry) => ({
    entry,
    recent: recentAmountCount(entry, today),
  }));
  const recentEnriched = enriched.filter((item) => item.recent > 0);
  if (recentEnriched.length > 0) {
    recentEnriched.sort((a, b) => {
      if (b.recent !== a.recent) return b.recent - a.recent;
      if (b.entry.lastDateKey !== a.entry.lastDateKey) {
        return b.entry.lastDateKey > a.entry.lastDateKey ? 1 : -1;
      }
      return b.entry.count - a.entry.count;
    });
    return recentEnriched[0]?.entry ?? null;
  }
  enriched.sort((a, b) => {
    if (b.entry.lastDateKey !== a.entry.lastDateKey) {
      return b.entry.lastDateKey > a.entry.lastDateKey ? 1 : -1;
    }
    if (b.entry.count !== a.entry.count) return b.entry.count - a.entry.count;
    return b.recent - a.recent;
  });
  return enriched[0]?.entry ?? null;
}

function normalizeRawMap(
  raw: ReadonlyMap<string, number>,
  selectedId: string | null,
): Map<string, number> {
  const entries = [...raw.entries()]
    .filter(([, score]) => score >= CANDIDATE_MIN_SCORE)
    .sort((a, b) => b[1] - a[1]);
  const result = new Map<string, number>();
  if (entries.length === 0) {
    if (selectedId !== null) result.set(selectedId, 1);
    return result;
  }
  const selectedRaw = selectedId !== null ? raw.get(selectedId) : undefined;
  const denom =
    selectedRaw !== undefined && selectedRaw >= CANDIDATE_MIN_SCORE
      ? selectedRaw
      : (entries[0]?.[1] ?? 1);
  for (const [id, score] of entries) {
    if (selectedId !== null && id === selectedId) {
      result.set(id, 1);
    } else {
      const normalized = score / denom;
      result.set(id, selectedId !== null ? Math.min(0.999, normalized) : Math.min(1, normalized));
    }
  }
  if (selectedId !== null && !result.has(selectedId)) result.set(selectedId, 1);
  return result;
}

function normalizeTransferPairs(
  raw: readonly TransferPairScore[],
  selected: { accountId: string; toAccountId: string } | null,
): TransferPairScore[] {
  const byKey = new Map<string, TransferPairScore>();
  for (const pair of raw) {
    if (pair.accountId === pair.toAccountId) continue;
    if (pair.score < CANDIDATE_MIN_SCORE || pair.score <= 0) continue;
    const key = `${pair.accountId}\u0000${pair.toAccountId}`;
    const existing = byKey.get(key);
    if (!existing || pair.score > existing.score) byKey.set(key, { ...pair });
  }
  const selectedKey = selected ? `${selected.accountId}\u0000${selected.toAccountId}` : null;
  const selectedRaw = selectedKey !== null ? byKey.get(selectedKey)?.score : undefined;
  const maxRaw = [...byKey.values()].reduce((max, pair) => Math.max(max, pair.score), 0);
  const denom =
    selectedRaw !== undefined && selectedRaw >= CANDIDATE_MIN_SCORE ? selectedRaw : maxRaw;
  const result: TransferPairScore[] = [];
  for (const [key, pair] of byKey) {
    if (selectedKey !== null && key === selectedKey) {
      result.push({ accountId: pair.accountId, toAccountId: pair.toAccountId, score: 1 });
    } else if (denom > 0) {
      const normalized = pair.score / denom;
      result.push({
        accountId: pair.accountId,
        toAccountId: pair.toAccountId,
        score:
          selectedKey !== null ? Math.min(0.999, normalized) : Math.min(1, normalized),
      });
    }
  }
  if (selected !== null && selectedKey !== null && !byKey.has(selectedKey)) {
    result.push({ accountId: selected.accountId, toAccountId: selected.toAccountId, score: 1 });
  }
  return result.sort((a, b) => b.score - a.score);
}

export function recommendTransaction(
  baseline: Baseline,
  input: TransactionSuggestionInput,
): TransactionSuggestion {
  const allowed = input.allowed;
  const fixed = effectiveFixedFields(input);
  const ctx: SuggestionScoreContext = {
    amountCents: input.amountBaseCents,
    currency: input.currency,
    today: input.today,
    hour: input.hour,
    weekday: input.weekday,
  };
  const hasAmount = input.amountBaseCents > 0;

  let type: SuggestTransactionType | null = input.type;
  let typeSource: SuggestionSource = 'none';

  if (type === null && hasAmount) {
    const crossEntries = identityCandidates(baseline, null, allowed, fixed);
    const crossScores = scoresWithPrior(crossEntries, ctx);
    const ranked = crossEntries
      .map((entry, index) => ({ entry, score: crossScores[index] ?? 0 }))
      .sort((a, b) => b.score - a.score);
    const top = ranked[0];
    const second = ranked[1];
    if (
      top &&
      top.score >= AUTO_SELECT_MIN_SCORE &&
      (!second || top.score >= second.score * IDENTITY_DOMINANCE)
    ) {
      type = top.entry.type;
      typeSource = 'statistics';
    } else {
      const totals: Record<SuggestTransactionType, number> = {
        expense: 0,
        income: 0,
        transfer: 0,
      };
      for (const item of ranked) totals[item.entry.type] += item.score;
      let bestType: SuggestTransactionType | null = null;
      let bestScore = 0;
      for (const candidate of ['expense', 'income', 'transfer'] as const) {
        if (totals[candidate] > bestScore) {
          bestType = candidate;
          bestScore = totals[candidate];
        }
      }
      if (bestType !== null && bestScore >= AUTO_SELECT_MIN_SCORE) {
        type = bestType;
        typeSource = 'statistics';
      }
    }
  }

  let category: PickedField;
  let account: PickedField;
  let toAccount: PickedField;
  if (type !== null) {
    const selection = selectWithinType(baseline, type, ctx, fixed, allowed);
    category = selection.category;
    account = selection.account;
    toAccount = selection.toAccount;
  } else {
    category = initPickedField(fixed.categoryId, true);
    account = initPickedField(fixed.accountId, true);
    toAccount = initPickedField(fixed.toAccountId, true);
  }

  let fallbackGroup: IdentityBaselineEntry | null = null;
  if (type === null) {
    fallbackGroup = pickFallbackGroup(baseline, null, allowed, fixed, ctx.today);
    if (fallbackGroup) {
      type = fallbackGroup.type;
      typeSource = 'recent';
    } else {
      type = 'expense';
      typeSource = 'none';
    }
  } else if (
    category.pending ||
    account.pending ||
    (type === 'transfer' && toAccount.pending)
  ) {
    fallbackGroup = pickFallbackGroup(baseline, type, allowed, fixed, ctx.today);
  }

  if (fallbackGroup) {
    if (category.pending) {
      category = {
        value: fallbackGroup.categoryId,
        source: fallbackGroup.categoryId !== null ? 'recent' : 'none',
        pending: false,
      };
    }
    if (account.pending) {
      account = { value: fallbackGroup.accountId, source: 'recent', pending: false };
    }
    if (type === 'transfer' && toAccount.pending) {
      toAccount = {
        value: fallbackGroup.toAccountId,
        source: fallbackGroup.toAccountId !== null ? 'recent' : 'none',
        pending: false,
      };
    }
  }

  if (category.pending) category = { value: null, source: 'none', pending: false };
  if (account.pending) account = { value: null, source: 'none', pending: false };
  if (toAccount.pending) toAccount = { value: null, source: 'none', pending: false };

  const finalType = type;

  const categoryRaw = categoryRawScores(baseline, finalType, ctx, fixed, allowed);
  const categoryScores = normalizeRawMap(categoryRaw, category.value);

  let accountScores: Map<string, number>;
  let transferPairs: TransferPairScore[] = [];
  if (finalType === 'transfer') {
    const rawPairs = pairRawScores(baseline, ctx, fixed, allowed);
    const selectedPair =
      account.value !== null && toAccount.value !== null && account.value !== toAccount.value
        ? { accountId: account.value, toAccountId: toAccount.value }
        : null;
    transferPairs = normalizeTransferPairs(rawPairs, selectedPair);
    const sourceScores = new Map<string, number>();
    for (const pair of transferPairs) {
      const current = sourceScores.get(pair.accountId);
      if (current === undefined || pair.score > current) sourceScores.set(pair.accountId, pair.score);
    }
    if (account.value !== null) {
      for (const [id, score] of sourceScores) {
        if (id !== account.value && score >= 1) sourceScores.set(id, 0.999);
      }
      sourceScores.set(account.value, 1);
    }
    accountScores = sourceScores;
  } else {
    const accountRaw = accountRawScores(baseline, finalType, ctx, fixed, allowed);
    accountScores = normalizeRawMap(accountRaw, account.value);
  }

  return {
    type: finalType,
    categoryId: category.value,
    accountId: account.value,
    toAccountId: toAccount.value,
    typeSource,
    categorySource: category.source,
    accountSource: account.source,
    toAccountSource: toAccount.source,
    categoryScores,
    accountScores,
    transferPairs,
  };
}

export function shouldRebuild(stored: StoredBaseline | null, sig: TxSignature): boolean {
  return (
    stored === null ||
    stored.baseline.v !== BASELINE_VERSION ||
    stored.meta.txCount !== sig.count ||
    stored.meta.maxUpdatedAt !== sig.maxUpdatedAt
  );
}
