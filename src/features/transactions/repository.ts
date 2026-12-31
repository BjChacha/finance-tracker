import { and, desc, eq, lt, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { asyncDb } from '@/db/async-query';
import { db, withTransaction } from '@/db/client';
import { accounts, categories, projects, transactions, type CategorySource, type TransactionType } from '@/db/schema';
import { zh } from '@/i18n/zh';
import { monthRange } from '@/lib/date';
import { toDateKey } from '@/lib/date';
import { newId } from '@/lib/id';
import { RATE_SCALE, toBaseCents } from '@/lib/money';
import { parseTransactionSearchQuery, type TransactionSearchToken } from './search-query';
import { expenseAmount, incomeAmount, transactionConditions, type TxFilters } from './filters';
import { sanitizeTags } from './tags';
export type { TxFilters } from './filters';

export type TxListItem = {
  id: string;
  type: TransactionType;
  amount: number;
  fee: number;
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  date: number;
  dateKey: string;
  note: string;
  /** 交易标签（≤2 字短词，如「智能」）；见 ./tags.ts */
  tags: string[];
  /** 交易币种 ISO code */
  currency: string;
  /** 相对本位币汇率 ×1e6 */
  exchangeRate: number;
  /** 本位币金额（分） */
  amountBaseCents: number;
  /** 仅 transfer：转入侧金额（目标币种，分） */
  toAmount: number | null;
  categoryName: string | null;
  categoryIcon: string | null;
  categoryColor: string | null;
  parentCategoryName: string | null;
  projectId: string | null;
  projectName: string | null;
  projectIcon: string | null;
  projectColor: string | null;
  accountName: string | null;
  toAccountName: string | null;
  /** 周期记账生成时的规则 id（资产候选识别用；历史 fixture 可省略） */
  recurringRuleId?: string | null;
};

const toAccounts = alias(accounts, 'to_accounts');
const parentCategories = alias(categories, 'parent_categories');

const txSelect = {
  id: transactions.id,
  type: transactions.type,
  amount: transactions.amount,
  fee: transactions.fee,
  currency: transactions.currency,
  exchangeRate: transactions.exchangeRate,
  amountBaseCents: transactions.amountBaseCents,
  toAmount: transactions.toAmount,
  accountId: transactions.accountId,
  toAccountId: transactions.toAccountId,
  categoryId: transactions.categoryId,
  date: transactions.date,
  dateKey: transactions.dateKey,
  note: transactions.note,
  tags: transactions.tags,
  categoryName: categories.name,
  categoryIcon: categories.icon,
  categoryColor: categories.color,
  parentCategoryName: parentCategories.name,
  projectId: transactions.projectId,
  projectName: projects.name,
  projectIcon: projects.icon,
  projectColor: projects.color,
  accountName: accounts.name,
  toAccountName: toAccounts.name,
  recurringRuleId: transactions.recurringRuleId,
};

/** 按月（或全部时间）+ 可选筛选查询明细，date desc */
export async function listTransactions(filters: TxFilters): Promise<TxListItem[]> {
  const conditions = transactionConditions(filters);

  return asyncDb
    .select(txSelect)
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(parentCategories, eq(categories.parentId, parentCategories.id))
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(toAccounts, eq(transactions.toAccountId, toAccounts.id))
    .leftJoin(projects, eq(transactions.projectId, projects.id))
    .where(and(...conditions))
    .orderBy(desc(transactions.date), desc(transactions.createdAt), desc(transactions.id));
}

export async function transactionPage(filters: TxFilters, cursor: TransactionSearchCursor | null = null,
  pageSize = 50): Promise<TransactionSearchPage> {
  const limit = Math.max(1, Math.min(100, Math.trunc(pageSize) || 50));
  const conditions = transactionConditions(filters);
  if (cursor) conditions.push(cursorCondition(cursor));
  const rows = await asyncDb.select({ ...txSelect, createdAt: transactions.createdAt })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(parentCategories, eq(categories.parentId, parentCategories.id))
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(toAccounts, eq(transactions.toAccountId, toAccounts.id))
    .leftJoin(projects, eq(transactions.projectId, projects.id))
    .where(and(...conditions))
    .orderBy(desc(transactions.date), desc(transactions.createdAt), desc(transactions.id)).limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { items: page.map(({ createdAt: _createdAt, ...row }) => row),
    nextCursor: rows.length > limit && last
      ? { date: last.date, createdAt: last.createdAt, id: last.id } : null };
}

export type LedgerTotals = { income: number; expense: number; count: number };
export type LedgerDay = LedgerTotals & { dateKey: string };

export async function transactionDailyTotals(filters: TxFilters): Promise<LedgerDay[]> {
  return asyncDb.select({ dateKey: transactions.dateKey,
    income: sql<number>`COALESCE(SUM(${incomeAmount()}), 0)`.mapWith(Number),
    expense: sql<number>`COALESCE(SUM(${expenseAmount()}), 0)`.mapWith(Number),
    count: sql<number>`COUNT(*)`.mapWith(Number),
  }).from(transactions).leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(...transactionConditions(filters))).groupBy(transactions.dateKey)
    .orderBy(desc(transactions.dateKey));
}

export async function transactionTotals(filters: TxFilters): Promise<LedgerTotals> {
  const [row] = await asyncDb.select({
    income: sql<number>`COALESCE(SUM(${incomeAmount()}), 0)`.mapWith(Number),
    expense: sql<number>`COALESCE(SUM(${expenseAmount()}), 0)`.mapWith(Number),
    count: sql<number>`COUNT(*)`.mapWith(Number),
  }).from(transactions).leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(and(...transactionConditions(filters)));
  return row ?? { income: 0, expense: 0, count: 0 };
}

export async function largestExpenses(range: NonNullable<TxFilters['range']>, limit = 3): Promise<TxListItem[]> {
  return asyncDb.select(txSelect).from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(parentCategories, eq(categories.parentId, parentCategories.id))
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(toAccounts, eq(transactions.toAccountId, toAccounts.id))
    .leftJoin(projects, eq(transactions.projectId, projects.id))
    .where(and(...transactionConditions({ range, type: 'expense' })))
    .orderBy(desc(expenseAmount()), desc(transactions.date), desc(transactions.id)).limit(limit);
}

/** 最近 N 笔交易（跨月、全局，date desc）—— 首页「最近交易」用 */
export async function listRecentTransactions(limit: number): Promise<TxListItem[]> {
  return asyncDb
    .select(txSelect)
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(parentCategories, eq(categories.parentId, parentCategories.id))
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(toAccounts, eq(transactions.toAccountId, toAccounts.id))
    .leftJoin(projects, eq(transactions.projectId, projects.id))
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .limit(limit);
}

export type TransactionSearchCursor = {
  date: number;
  createdAt: number;
  id: string;
};

export type TransactionSearchInput = {
  query: string;
  cursor?: TransactionSearchCursor | null;
  pageSize?: number;
};

export type TransactionSearchPage = {
  items: TxListItem[];
  nextCursor: TransactionSearchCursor | null;
};

const DEFAULT_SEARCH_PAGE_SIZE = 50;
const MAX_SEARCH_PAGE_SIZE = 100;

function likeCondition(field: SQLWrapper, pattern: string): SQL {
  return sql`lower(coalesce(${field}, '')) LIKE ${pattern} ESCAPE '~'`;
}

function tokenCondition(token: TransactionSearchToken): SQL {
  if (token.kind === 'amount') {
    const amountText = sql<string>`printf('%d.%02d', ${transactions.amount} / 100, ${transactions.amount} % 100)`;
    return sql`${amountText} LIKE ${`${token.value}%`} ESCAPE '~'`;
  }

  const typeLabel = sql<string>`CASE ${transactions.type}
    WHEN 'expense' THEN ${`${zh.tx.expense} expense`}
    WHEN 'income' THEN ${`${zh.tx.income} income`}
    WHEN 'transfer' THEN ${`${zh.tx.transfer} transfer`}
    ELSE ''
  END`;
  return or(
    likeCondition(transactions.note, token.likePattern),
    likeCondition(categories.name, token.likePattern),
    likeCondition(parentCategories.name, token.likePattern),
    likeCondition(accounts.name, token.likePattern),
    likeCondition(toAccounts.name, token.likePattern),
    likeCondition(projects.name, token.likePattern),
    likeCondition(typeLabel, token.likePattern),
  )!;
}

function cursorCondition(cursor: TransactionSearchCursor): SQL {
  return or(
    lt(transactions.date, cursor.date),
    and(eq(transactions.date, cursor.date), lt(transactions.createdAt, cursor.createdAt)),
    and(
      eq(transactions.date, cursor.date),
      eq(transactions.createdAt, cursor.createdAt),
      lt(transactions.id, cursor.id),
    ),
  )!;
}

/** Search all transaction history with AND-combined tokens and stable keyset pagination. */
export async function searchTransactions({
  query,
  cursor = null,
  pageSize = DEFAULT_SEARCH_PAGE_SIZE,
}: TransactionSearchInput): Promise<TransactionSearchPage> {
  const { tokens } = parseTransactionSearchQuery(query);
  if (tokens.length === 0) return { items: [], nextCursor: null };

  const normalizedPageSize = Math.max(
    1,
    Math.min(MAX_SEARCH_PAGE_SIZE, Math.trunc(pageSize) || DEFAULT_SEARCH_PAGE_SIZE),
  );
  const conditions = tokens.map(tokenCondition);
  if (cursor) conditions.push(cursorCondition(cursor));

  const rows = await asyncDb
    .select({ ...txSelect, createdAt: transactions.createdAt })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(parentCategories, eq(categories.parentId, parentCategories.id))
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(toAccounts, eq(transactions.toAccountId, toAccounts.id))
    .leftJoin(projects, eq(transactions.projectId, projects.id))
    .where(and(...conditions))
    .orderBy(desc(transactions.date), desc(transactions.createdAt), desc(transactions.id))
    .limit(normalizedPageSize + 1);

  const pageRows = rows.slice(0, normalizedPageSize);
  const last = pageRows.at(-1);
  return {
    items: pageRows.map(({ createdAt: _createdAt, ...item }) => item),
    nextCursor:
      rows.length > normalizedPageSize && last
        ? { date: last.date, createdAt: last.createdAt, id: last.id }
        : null,
  };
}

export type MonthSummary = { income: number; expense: number };
export type DaySummary = { income: number; expense: number };

// 口径：收入/支出按本位币分；转账不计收支，其手续费（按汇率折本位币）计支出。
const incomeExpr = () =>
  sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'income' THEN ${transactions.amountBaseCents} ELSE 0 END), 0)`.mapWith(
    Number,
  );
const expenseExpr = () =>
  sql<number>`COALESCE(SUM(CASE
    WHEN ${transactions.type} = 'expense' THEN ${transactions.amountBaseCents}
    WHEN ${transactions.type} = 'transfer' THEN CAST(ROUND(${transactions.fee} * ${transactions.exchangeRate} / 1000000.0) AS INTEGER)
    ELSE 0 END), 0)`.mapWith(Number);

/** 本月收入/支出（本位币分；SQL 聚合；transfer 不计入，transfer 的 fee 计入支出） */
export async function monthSummary(monthKey: string): Promise<MonthSummary> {
  const [start, end] = monthRange(monthKey);
  const [row] = await asyncDb
    .select({ income: incomeExpr(), expense: expenseExpr() })
    .from(transactions)
    .where(and(sql`${transactions.dateKey} >= ${start}`, sql`${transactions.dateKey} <= ${end}`));
  return row ?? { income: 0, expense: 0 };
}

/** 单日收入/支出（本位币分；规则同 monthSummary：transfer 不计，其 fee 计入支出） */
export async function daySummary(dateKey: string): Promise<DaySummary> {
  const [row] = await asyncDb
    .select({ income: incomeExpr(), expense: expenseExpr() })
    .from(transactions)
    .where(eq(transactions.dateKey, dateKey));
  return row ?? { income: 0, expense: 0 };
}

/** 全部时间收入/支出（本位币分；规则同 monthSummary，全表聚合） */
export async function allTimeSummary(): Promise<MonthSummary> {
  const [row] = await asyncDb
    .select({ income: incomeExpr(), expense: expenseExpr() })
    .from(transactions);
  return row ?? { income: 0, expense: 0 };
}

export async function getTransactionById(id: string): Promise<TxListItem | null> {
  const rows = asyncDb
    .select(txSelect)
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(parentCategories, eq(categories.parentId, parentCategories.id))
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(toAccounts, eq(transactions.toAccountId, toAccounts.id))
    .leftJoin(projects, eq(transactions.projectId, projects.id))
    .where(eq(transactions.id, id))
    .limit(1);
  return (await rows)[0] ?? null;
}

export type TxInput = {
  type: TransactionType;
  /** 分，>0，交易币种下的金额 */
  amount: number;
  /** 分，仅 transfer 使用 */
  fee?: number;
  accountId: string;
  toAccountId?: string | null;
  categoryId: string;
  /** 可选：所属项目 */
  projectId?: string | null;
  /** Unix 毫秒 */
  date: number;
  note?: string;
  /** 交易标签（≤2 字短词）；缺省不写（更新时保留库中既有标签） */
  tags?: string[];
  /** 交易币种 ISO code，默认 CNY（应与账户币种一致） */
  currency?: string;
  /** 相对本位币汇率 ×1e6，默认 RATE_SCALE（1.0，即本位币） */
  exchangeRate?: number;
  /** 仅 transfer：转入侧金额（目标账户币种，分）。缺省=amount（视同同币种） */
  toAmount?: number;
  /** 客户端幂等键（如快捷记账 handoffId）；同键重复提交返回既有记录 id */
  clientTag?: string | null;
  /** 分类归属来源（统计用）；缺省 'manual' */
  categorySource?: CategorySource;
};

type NormalizedTx = TxInput & {
  fee: number;
  currency: string;
  exchangeRate: number;
  amountBaseCents: number;
  toAmount?: number;
  dateKey: string;
  tags: string[];
};

/** 校验并归一化输入；不合法抛错。同时计算本位币金额 amountBaseCents。 */
function normalize(input: TxInput): NormalizedTx {
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw new Error('金额必须为正数');
  }
  const fee = input.fee ?? 0;
  if (!Number.isSafeInteger(fee) || fee < 0) throw new Error('手续费不能为负');

  const currency = (input.currency ?? 'CNY').trim().toUpperCase() || 'CNY';
  const exchangeRate =
    Number.isSafeInteger(input.exchangeRate) && (input.exchangeRate as number) > 0
      ? (input.exchangeRate as number)
      : RATE_SCALE;
  const amountBaseCents = toBaseCents(input.amount, exchangeRate);
  if (!input.categoryId) throw new Error('请选择分类');
  const tags = sanitizeTags(input.tags);

  if (input.type === 'transfer') {
    if (!input.toAccountId) throw new Error('转账必须指定转入账户');
    if (input.toAccountId === input.accountId) throw new Error('转出与转入账户不能相同');
    const toAmount =
      Number.isSafeInteger(input.toAmount) && (input.toAmount as number) > 0
        ? (input.toAmount as number)
        : input.amount;
    return { ...input, projectId: input.projectId ?? null, fee, currency, exchangeRate, amountBaseCents, toAmount, tags, dateKey: toDateKey(input.date) };
  }
  return { ...input, toAccountId: null, toAmount: undefined, projectId: input.projectId ?? null, fee: 0, currency, exchangeRate, amountBaseCents, tags, dateKey: toDateKey(input.date) };
}

/** 构造单条交易插入值（createTransaction 与 createTransactions 共用） */
function transactionInsertValues(n: NormalizedTx, id: string, now: number) {
  return {
    id,
    type: n.type,
    amount: n.amount,
    fee: n.fee,
    currency: n.currency,
    exchangeRate: n.exchangeRate,
    amountBaseCents: n.amountBaseCents,
    accountId: n.accountId,
    toAccountId: n.toAccountId ?? null,
    toAmount: n.type === 'transfer' ? (n.toAmount ?? n.amount) : null,
    categoryId: n.categoryId ?? null,
    projectId: n.projectId ?? null,
    date: n.date,
    dateKey: n.dateKey,
    note: n.note ?? '',
    tags: n.tags,
    clientTag: n.clientTag ?? null,
    categorySource: n.categorySource ?? 'manual',
    createdAt: now,
    updatedAt: now,
  };
}

/** 插入一条已归一化交易；clientTag 冲突时返回既有记录 id */
async function insertNormalizedTransaction(n: NormalizedTx): Promise<string> {
  const now = Date.now();
  const id = newId();
  const inserted = await db
    .insert(transactions)
    .values(transactionInsertValues(n, id, now))
    // Idempotency: a quick-add handoff can be double-submitted (revived form, retried
    // mutation). The unique client_tag collapses the second write into a no-op.
    .onConflictDoNothing({ target: transactions.clientTag })
    .returning({ id: transactions.id });
  if (inserted.length > 0) return inserted[0]!.id;

  if (n.clientTag) {
    const existing = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.clientTag, n.clientTag))
      .limit(1);
    if (existing.length > 0) return existing[0]!.id;
  }

  // Defensive: conflict without a client tag (or a missing row right after insert)
  // should be impossible; surface it instead of silently returning a wrong id.
  throw new Error(zh.tx.createConflict);
}

export async function createTransaction(input: TxInput): Promise<string> {
  return insertNormalizedTransaction(normalize(input));
}

/**
 * 原子批量创建交易：先校验全部输入，再在单个事务里逐条插入。
 * 任一输入非法在开启事务前抛错；任一插入失败整批回滚；返回与 inputs 对齐的 id。
 */
export async function createTransactions(inputs: TxInput[]): Promise<string[]> {
  if (inputs.length === 0) return [];
  const normalized = inputs.map((input) => normalize(input));
  return withTransaction(async () => {
    const ids: string[] = [];
    for (const n of normalized) {
      ids.push(await insertNormalizedTransaction(n));
    }
    return ids;
  });
}

export async function updateTransaction(id: string, input: TxInput): Promise<void> {
  const n = normalize(input);
  await db
    .update(transactions)
    .set({
      type: n.type,
      amount: n.amount,
      fee: n.fee,
      currency: n.currency,
      exchangeRate: n.exchangeRate,
      amountBaseCents: n.amountBaseCents,
      accountId: n.accountId,
      toAccountId: n.toAccountId ?? null,
      toAmount: n.type === 'transfer' ? (n.toAmount ?? n.amount) : null,
      categoryId: n.categoryId ?? null,
      projectId: n.projectId ?? null,
      date: n.date,
      dateKey: n.dateKey,
      note: n.note ?? '',
      // 未显式给出 tags 时保留库中既有标签，避免非编辑调用方静默清掉标签
      ...(input.tags === undefined ? {} : { tags: n.tags }),
      categorySource: n.categorySource ?? 'manual',
      updatedAt: Date.now(),
    })
    .where(eq(transactions.id, id));
}

export async function removeTransaction(id: string): Promise<void> {
  await db.delete(transactions).where(eq(transactions.id, id));
}
