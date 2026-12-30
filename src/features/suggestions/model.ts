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

export function shouldRebuild(stored: StoredBaseline | null, sig: TxSignature): boolean {
  return (
    stored === null ||
    stored.baseline.v !== BASELINE_VERSION ||
    stored.meta.txCount !== sig.count ||
    stored.meta.maxUpdatedAt !== sig.maxUpdatedAt
  );
}
