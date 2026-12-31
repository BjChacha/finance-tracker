import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { asyncDb } from '@/db/async-query';
import { db, withTransaction } from '@/db/client';
import {
  accounts,
  categories,
  projects,
  transactions,
  type Project,
  type ProjectStatus,
  type TransactionType,
} from '@/db/schema';
import type { TxListItem } from '@/features/transactions/repository';
import { todayKey } from '@/lib/date';
import { newId } from '@/lib/id';
import {
  CLUSTER_LOOKBACK_DAYS,
  dateKeyToDayNumber,
  dayNumberToDateKey,
  type ClusterTransaction,
} from './clustering';

/* --------------------------------- 基础 CRUD --------------------------------- */

/** 未归档项目，按 sortOrder → createdAt 排序 */
export async function listProjects(): Promise<Project[]> {
  return asyncDb
    .select()
    .from(projects)
    .where(eq(projects.archived, 0))
    .orderBy(asc(projects.sortOrder), asc(projects.createdAt));
}

export type ProjectInput = {
  name: string;
  icon: string;
  color: string;
  /** 缺省在创建时为 'active'，更新时保持原值 */
  status?: ProjectStatus;
  /** 'YYYY-MM-DD'；null / 空 表示无边界 */
  startDateKey?: string | null;
  endDateKey?: string | null;
  /** 预算（分，本位币 CNY）；null 表示不设预算 */
  budgetCents?: number | null;
};

function normalizeDateKey(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return dateKeyToDayNumber(trimmed) === null ? null : trimmed;
}

function normalizeBudgetCents(value: number | null | undefined): number | null {
  if (value == null) return null;
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value);
}

export async function getProjectById(id: string): Promise<Project | null> {
  const [row] = await asyncDb.select().from(projects).where(eq(projects.id, id)).limit(1);
  return row ?? null;
}

export async function createProject(input: ProjectInput): Promise<string> {
  const now = Date.now();
  const id = newId();
  await db.insert(projects).values({
    id,
    name: input.name,
    icon: input.icon,
    color: input.color,
    sortOrder: now,
    archived: 0,
    status: input.status ?? 'active',
    startDateKey: normalizeDateKey(input.startDateKey),
    endDateKey: normalizeDateKey(input.endDateKey),
    budgetCents: normalizeBudgetCents(input.budgetCents),
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

export async function updateProject(id: string, input: ProjectInput): Promise<void> {
  const patch: Partial<typeof projects.$inferInsert> = {
    name: input.name,
    icon: input.icon,
    color: input.color,
    updatedAt: Date.now(),
  };
  if (input.status !== undefined) patch.status = input.status;
  if (input.startDateKey !== undefined) patch.startDateKey = normalizeDateKey(input.startDateKey);
  if (input.endDateKey !== undefined) patch.endDateKey = normalizeDateKey(input.endDateKey);
  if (input.budgetCents !== undefined) patch.budgetCents = normalizeBudgetCents(input.budgetCents);
  await db.update(projects).set(patch).where(eq(projects.id, id));
}

export async function archiveProject(id: string): Promise<void> {
  await db.update(projects).set({ archived: 1, updatedAt: Date.now() }).where(eq(projects.id, id));
}

/* ------------------------------- 列表 + 聚合统计 ------------------------------- */

export type ProjectCurrencyTotal = { currency: string; totalCents: number };

export type ProjectWithStats = Project & {
  txCount: number;
  expenseBaseCents: number;
  incomeBaseCents: number;
  minDateKey: string | null;
  maxDateKey: string | null;
  /** 与 maxDateKey 同值：供 auto-tag 使用 */
  latestDateKey: string | null;
  /** 主币种（优先非 CNY；按笔数） */
  dominantCurrency: string | null;
  /** 各币种支出合计（本位币分），降序 */
  currencies: ProjectCurrencyTotal[];
};

const EXPENSE_CONTRIBUTION_SQL = sql<number>`CASE
  WHEN ${transactions.type} = 'expense' THEN ${transactions.amountBaseCents}
  WHEN ${transactions.type} = 'transfer' THEN CAST(ROUND(${transactions.fee} * ${transactions.exchangeRate} / 1000000.0) AS INTEGER)
  ELSE 0 END`;

const INCOME_SQL = sql<number>`CASE WHEN ${transactions.type} = 'income' THEN ${transactions.amountBaseCents} ELSE 0 END`;

/** 项目列表 + 每笔关联交易的聚合：笔数、支出/收入（本位币分）、日期跨度、币种分布。含已归档项目。 */
export async function listProjectsWithStats(): Promise<ProjectWithStats[]> {
  // 三个聚合互不依赖：并行走只读异步连接，避免 JS 线程被三次同步查询串起来阻塞
  const [projectRows, totals, currencyRows] = await Promise.all([
    asyncDb
      .select()
      .from(projects)
      .orderBy(asc(projects.archived), asc(projects.sortOrder), asc(projects.createdAt)),
    asyncDb
      .select({
        projectId: transactions.projectId,
        txCount: sql<number>`COUNT(*)`.mapWith(Number),
        expenseBaseCents: sql<number>`COALESCE(SUM(${EXPENSE_CONTRIBUTION_SQL}), 0)`.mapWith(Number),
        incomeBaseCents: sql<number>`COALESCE(SUM(${INCOME_SQL}), 0)`.mapWith(Number),
        minDateKey: sql<string | null>`MIN(${transactions.dateKey})`,
        maxDateKey: sql<string | null>`MAX(${transactions.dateKey})`,
      })
      .from(transactions)
      .where(isNotNull(transactions.projectId))
      .groupBy(transactions.projectId),
    asyncDb
      .select({
        projectId: transactions.projectId,
        currency: transactions.currency,
        txCount: sql<number>`COUNT(*)`.mapWith(Number),
        totalCents: sql<number>`COALESCE(SUM(${EXPENSE_CONTRIBUTION_SQL}), 0)`.mapWith(Number),
      })
      .from(transactions)
      .where(isNotNull(transactions.projectId))
      .groupBy(transactions.projectId, transactions.currency),
  ]);

  const totalsByProject = new Map<string, (typeof totals)[number]>();
  for (const row of totals) {
    if (row.projectId) totalsByProject.set(row.projectId, row);
  }
  const currenciesByProject = new Map<string, (typeof currencyRows)[number][]>();
  for (const row of currencyRows) {
    if (!row.projectId) continue;
    const list = currenciesByProject.get(row.projectId) ?? [];
    list.push(row);
    currenciesByProject.set(row.projectId, list);
  }

  return projectRows.map((project) => {
    const agg = totalsByProject.get(project.id);
    const currencyStats = (currenciesByProject.get(project.id) ?? [])
      .map((row) => ({
        currency: row.currency,
        txCount: Number(row.txCount),
        totalCents: Number(row.totalCents),
      }))
      .sort(
        (left, right) =>
          right.totalCents - left.totalCents || left.currency.localeCompare(right.currency),
      );
    const foreign = currencyStats.filter((row) => row.currency !== 'CNY');
    const dominantPool = foreign.length > 0 ? foreign : currencyStats;
    const dominant = [...dominantPool].sort(
      (left, right) =>
        right.txCount - left.txCount ||
        right.totalCents - left.totalCents ||
        left.currency.localeCompare(right.currency),
    )[0];
    return {
      ...project,
      txCount: Number(agg?.txCount ?? 0),
      expenseBaseCents: Number(agg?.expenseBaseCents ?? 0),
      incomeBaseCents: Number(agg?.incomeBaseCents ?? 0),
      minDateKey: agg?.minDateKey ?? null,
      maxDateKey: agg?.maxDateKey ?? null,
      latestDateKey: agg?.maxDateKey ?? null,
      dominantCurrency: dominant?.currency ?? null,
      currencies: currencyStats.map((row) => ({
        currency: row.currency,
        totalCents: row.totalCents,
      })),
    };
  });
}

/** 活跃（status='active' 且未归档）项目的 auto-tag 索引（含主币种与最近交易日期）。 */
export type AutoTagProjectCandidate = {
  id: string;
  name: string;
  status: ProjectStatus;
  archived: number;
  startDateKey: string | null;
  endDateKey: string | null;
  dominantCurrency: string | null;
  latestDateKey: string | null;
  maxDateKey: string | null;
};

export async function listActiveProjectsForAutoTag(): Promise<AutoTagProjectCandidate[]> {
  const all = await listProjectsWithStats();
  return all
    .filter((project) => project.archived === 0 && project.status === 'active')
    .map((project) => ({
      id: project.id,
      name: project.name,
      status: project.status,
      archived: project.archived,
      startDateKey: project.startDateKey,
      endDateKey: project.endDateKey,
      dominantCurrency: project.dominantCurrency,
      latestDateKey: project.latestDateKey,
      maxDateKey: project.maxDateKey,
    }));
}

/* ------------------------------- 批量归集 / 候选 ------------------------------- */

/** 原子批量改写交易的项目归属（projectId=null 表示取消归集）。返回实际命中的交易数。 */
export async function assignTransactionsToProject(
  txIds: readonly string[],
  projectId: string | null,
): Promise<number> {
  const ids = [...new Set(txIds.filter((id) => typeof id === 'string' && id.length > 0))];
  if (ids.length === 0) return 0;
  return withTransaction(async () => {
    if (projectId !== null) {
      const [project] = await db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.id, projectId))
        .limit(1);
      if (!project) throw new Error(`Project not found: ${projectId}`);
    }
    const existing = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(inArray(transactions.id, ids));
    if (existing.length > 0) {
      await db
        .update(transactions)
        .set({ projectId, updatedAt: Date.now() })
        .where(inArray(transactions.id, existing.map((row) => row.id)));
    }
    return existing.length;
  });
}

/** 最近 180 天内未归集（无项目、非周期规则生成）的交易，供聚类检测使用。 */
export async function listClusterableTransactions(
  options: { today?: string } = {},
): Promise<ClusterTransaction[]> {
  const today = options.today ?? todayKey();
  const todayDay = dateKeyToDayNumber(today);
  if (todayDay === null) return [];
  const minDateKey = dayNumberToDateKey(todayDay - CLUSTER_LOOKBACK_DAYS);
  const parent = alias(categories, 'cluster_parent_categories');
  const rows = await asyncDb
    .select({
      id: transactions.id,
      dateKey: transactions.dateKey,
      type: transactions.type,
      amount: transactions.amount,
      amountBaseCents: transactions.amountBaseCents,
      currency: transactions.currency,
      note: transactions.note,
      fee: transactions.fee,
      exchangeRate: transactions.exchangeRate,
      categoryId: transactions.categoryId,
      categoryName: categories.name,
      parentCategoryName: parent.name,
      projectId: transactions.projectId,
      recurringRuleId: transactions.recurringRuleId,
    })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(parent, eq(categories.parentId, parent.id))
    .where(
      and(
        isNull(transactions.projectId),
        isNull(transactions.recurringRuleId),
        gte(transactions.dateKey, minDateKey),
        lte(transactions.dateKey, today),
      ),
    )
    .orderBy(asc(transactions.dateKey), asc(transactions.id));
  return rows.map((row) => ({ ...row, note: row.note ?? '' }));
}

/* ------------------------------- 项目详情聚合 ------------------------------- */

const detailToAccounts = alias(accounts, 'project_to_accounts');
const detailParentCategories = alias(categories, 'project_parent_categories');

const detailTxSelect = {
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
  parentCategoryId: detailParentCategories.id,
  parentCategoryName: detailParentCategories.name,
  parentCategoryIcon: detailParentCategories.icon,
  parentCategoryColor: detailParentCategories.color,
  projectId: transactions.projectId,
  projectName: projects.name,
  projectIcon: projects.icon,
  projectColor: projects.color,
  accountName: accounts.name,
  toAccountName: detailToAccounts.name,
  recurringRuleId: transactions.recurringRuleId,
};

type DetailTxRow = {
  id: string;
  type: TransactionType;
  amount: number;
  fee: number;
  currency: string;
  exchangeRate: number;
  amountBaseCents: number;
  toAmount: number | null;
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  date: number;
  dateKey: string;
  note: string;
  tags: string[];
  categoryName: string | null;
  categoryIcon: string | null;
  categoryColor: string | null;
  parentCategoryId: string | null;
  parentCategoryName: string | null;
  parentCategoryIcon: string | null;
  parentCategoryColor: string | null;
  projectId: string | null;
  projectName: string | null;
  projectIcon: string | null;
  projectColor: string | null;
  accountName: string | null;
  toAccountName: string | null;
  recurringRuleId: string | null;
};

function toTxListItem(row: DetailTxRow): TxListItem {
  const {
    parentCategoryId: _parentCategoryId,
    parentCategoryIcon: _parentCategoryIcon,
    parentCategoryColor: _parentCategoryColor,
    ...tx
  } = row;
  return tx;
}

function detailQuery() {
  return asyncDb
    .select(detailTxSelect)
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(detailParentCategories, eq(categories.parentId, detailParentCategories.id))
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(detailToAccounts, eq(transactions.toAccountId, detailToAccounts.id))
    .leftJoin(projects, eq(transactions.projectId, projects.id));
}

/** 未归集的最近交易（供「归集更多交易」快速选择器）。 */
export async function listUnlinkedTransactions(options: { limit?: number } = {}): Promise<TxListItem[]> {
  const limit = Math.max(1, Math.min(300, Math.trunc(options.limit ?? 200)));
  const rows = await detailQuery()
    .where(isNull(transactions.projectId))
    .orderBy(desc(transactions.date), desc(transactions.createdAt), desc(transactions.id))
    .limit(limit);
  return rows.map(toTxListItem);
}

export type ProjectCategoryStat = {
  id: string;
  name: string;
  color: string;
  icon: string;
  totalCents: number;
  pct: number;
};

export type ProjectDailyExpensePoint = {
  dateKey: string;
  /** 0 起的序号（Day 1 = 0） */
  dayOffset: number;
  label: string;
  detailLabel: string;
  expenseCents: number;
};

export type ProjectCurrencyMixItem = {
  currency: string;
  totalCents: number;
  amountCents: number;
  txCount: number;
};

export type ProjectTopExpenseItem = {
  id: string;
  dateKey: string;
  categoryName: string;
  note: string;
  amountCents: number;
  currency: string;
  amountBaseCents: number;
};

export type ProjectDetailStats = {
  project: Project;
  txCount: number;
  expenseBaseCents: number;
  incomeBaseCents: number;
  dailyAverageCents: number;
  durationDays: number;
  /** 项目有效期起止（显式日期优先，否则取关联交易的最早/最晚日期） */
  startDateKey: string | null;
  endDateKey: string | null;
  transactionMinDateKey: string | null;
  transactionMaxDateKey: string | null;
  categories: ProjectCategoryStat[];
  dailySeries: ProjectDailyExpensePoint[];
  currencies: ProjectCurrencyMixItem[];
  topExpenses: ProjectTopExpenseItem[];
  transactions: TxListItem[];
};

const UNCATEGORIZED_COLOR = '#9CA3AF';
const TRANSFER_FEES_COLOR = '#64748B';
const MAX_DAILY_SERIES_DAYS = 730;
const TOP_EXPENSE_LIMIT = 6;

function roundPct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

/** 交易计入项目支出的本位币分（支出全额；转账按手续费 × 汇率） */
function contributionCents(row: DetailTxRow): number {
  if (row.type === 'expense') return row.amountBaseCents;
  if (row.type === 'transfer' && row.fee > 0) {
    return Math.round((row.fee * row.exchangeRate) / 1_000_000);
  }
  return 0;
}

/** 项目详情页所需的全部聚合数据（分类构成、每日曲线、币种构成、Top 支出、关联交易）。 */
export async function getProjectDetailStats(projectId: string): Promise<ProjectDetailStats | null> {
  const project = await getProjectById(projectId);
  if (!project) return null;
  const rows = (await detailQuery()
    .where(eq(transactions.projectId, projectId))
    .orderBy(desc(transactions.date), desc(transactions.createdAt), desc(transactions.id))) as DetailTxRow[];

  const categoryTotals = new Map<string, ProjectCategoryStat>();
  const dailyTotals = new Map<string, number>();
  const currencyTotals = new Map<string, ProjectCurrencyMixItem>();
  const topExpenseRows: DetailTxRow[] = [];

  let expenseBaseCents = 0;
  let incomeBaseCents = 0;
  let txMinDay: number | null = null;
  let txMaxDay: number | null = null;

  for (const row of rows) {
    const day = dateKeyToDayNumber(row.dateKey);
    if (day !== null) {
      txMinDay = txMinDay === null ? day : Math.min(txMinDay, day);
      txMaxDay = txMaxDay === null ? day : Math.max(txMaxDay, day);
    }
    if (row.type === 'income') {
      incomeBaseCents += row.amountBaseCents;
      continue;
    }
    const contribution = contributionCents(row);
    if (row.type !== 'expense' && contribution <= 0) continue;
    expenseBaseCents += contribution;
    if (row.type === 'expense') topExpenseRows.push(row);

    const category = resolveCategoryStat(row);
    const existingCategory = categoryTotals.get(category.id);
    if (existingCategory) existingCategory.totalCents += contribution;
    else categoryTotals.set(category.id, { ...category, totalCents: contribution, pct: 0 });

    if (day !== null) dailyTotals.set(row.dateKey, (dailyTotals.get(row.dateKey) ?? 0) + contribution);

    const nativeAmount = row.type === 'expense' ? row.amount : row.fee;
    const currency = row.currency || 'CNY';
    const existingCurrency = currencyTotals.get(currency);
    if (existingCurrency) {
      existingCurrency.totalCents += contribution;
      existingCurrency.amountCents += nativeAmount;
      existingCurrency.txCount += 1;
    } else {
      currencyTotals.set(currency, {
        currency,
        totalCents: contribution,
        amountCents: nativeAmount,
        txCount: 1,
      });
    }
  }

  const categories = [...categoryTotals.values()]
    .map((item) => ({ ...item, pct: roundPct(item.totalCents, expenseBaseCents) }))
    .sort(
      (left, right) =>
        right.totalCents - left.totalCents || left.name.localeCompare(right.name),
    );

  const explicitStart = dateKeyToDayNumber(project.startDateKey ?? undefined);
  const explicitEnd = dateKeyToDayNumber(project.endDateKey ?? undefined);
  let startDay = explicitStart ?? txMinDay;
  let endDay = explicitEnd ?? txMaxDay;
  if (startDay === null && endDay !== null) startDay = endDay;
  if (endDay === null && startDay !== null) endDay = startDay;
  if (startDay !== null && endDay !== null && endDay < startDay) {
    const swap = startDay;
    startDay = endDay;
    endDay = swap;
  }
  const durationDays = startDay !== null && endDay !== null ? endDay - startDay + 1 : 1;

  const dailySeries: ProjectDailyExpensePoint[] = [];
  if (startDay !== null && endDay !== null) {
    let seriesStart = startDay;
    if (endDay - seriesStart + 1 > MAX_DAILY_SERIES_DAYS) seriesStart = endDay - MAX_DAILY_SERIES_DAYS + 1;
    for (let day = seriesStart; day <= endDay; day++) {
      const dateKey = dayNumberToDateKey(day);
      const dayOffset = day - seriesStart;
      dailySeries.push({
        dateKey,
        dayOffset,
        label: String(dayOffset + 1),
        detailLabel: `Day ${dayOffset + 1}`,
        expenseCents: dailyTotals.get(dateKey) ?? 0,
      });
    }
  }

  const currencies = [...currencyTotals.values()].sort(
    (left, right) =>
      right.totalCents - left.totalCents || left.currency.localeCompare(right.currency),
  );

  const topExpenses: ProjectTopExpenseItem[] = topExpenseRows
    .sort(
      (left, right) =>
        right.amountBaseCents - left.amountBaseCents ||
        right.dateKey.localeCompare(left.dateKey) ||
        left.id.localeCompare(right.id),
    )
    .slice(0, TOP_EXPENSE_LIMIT)
    .map((row) => ({
      id: row.id,
      dateKey: row.dateKey,
      categoryName: row.parentCategoryName ?? row.categoryName ?? '未分类',
      note: row.note ?? '',
      amountCents: row.amount,
      currency: row.currency,
      amountBaseCents: row.amountBaseCents,
    }));

  const txMinDateKey = txMinDay !== null ? dayNumberToDateKey(txMinDay) : null;
  const txMaxDateKey = txMaxDay !== null ? dayNumberToDateKey(txMaxDay) : null;
  const startDateKey = startDay !== null ? dayNumberToDateKey(startDay) : null;
  const endDateKey = endDay !== null ? dayNumberToDateKey(endDay) : null;

  return {
    project,
    txCount: rows.length,
    expenseBaseCents,
    incomeBaseCents,
    dailyAverageCents: Math.round(expenseBaseCents / Math.max(1, durationDays)),
    durationDays,
    startDateKey,
    endDateKey,
    transactionMinDateKey: txMinDateKey,
    transactionMaxDateKey: txMaxDateKey,
    categories,
    dailySeries,
    currencies,
    topExpenses,
    transactions: rows.map(toTxListItem),
  };
}

function resolveCategoryStat(row: DetailTxRow): {
  id: string;
  name: string;
  color: string;
  icon: string;
} {
  if (row.type === 'transfer') {
    return { id: '__transfer_fees__', name: '转账手续费', color: TRANSFER_FEES_COLOR, icon: 'arrow-left-right' };
  }
  if (row.parentCategoryId) {
    return {
      id: row.parentCategoryId,
      name: row.parentCategoryName ?? row.categoryName ?? '未分类',
      color: row.parentCategoryColor ?? UNCATEGORIZED_COLOR,
      icon: row.parentCategoryIcon ?? 'package',
    };
  }
  if (row.categoryId) {
    return {
      id: row.categoryId,
      name: row.categoryName ?? '未分类',
      color: row.categoryColor ?? UNCATEGORIZED_COLOR,
      icon: row.categoryIcon ?? 'package',
    };
  }
  return { id: '__uncategorized__', name: '未分类', color: UNCATEGORIZED_COLOR, icon: 'package' };
}
