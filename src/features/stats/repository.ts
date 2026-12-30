import { assetHistory } from '@/features/accounts/history';
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { asyncDb } from "@/db/async-query";
import { categories, transactions } from "@/db/schema";
import { expenseAmount, incomeAmount, transferFeeAmount, TRANSFER_FEES_ID, UNCATEGORIZED_ID } from '@/features/transactions/filters';
import { listAccountsWithBalance } from "@/features/accounts";
import { dayjs, monthRange, toMonthKey, todayKey } from "@/lib/date";
import {
	buildTrendSeries,
	monthKeysBack,
	withPercent,
	type NetWorthPoint,
	type TrendGranularity,
	type TrendPoint,
} from "./transform";

/** 统计日期范围（date_key 闭区间） */
export type StatsRange = { start: string; end: string };
export type BreakdownType = "expense" | "income";

export type CategorySlice = {
	categoryId: string;
	name: string;
	icon: string;
	color: string;
	/** 分 */
	total: number;
	/** 占比 %（一位小数） */
	pct: number;
};

function inRange(range: StatsRange) {
	return and(
		sql`${transactions.dateKey} >= ${range.start}`,
		sql`${transactions.dateKey} <= ${range.end}`,
	);
}

/** 全部交易的实际日期范围（min/max dateKey）；空表时兜底当月，保证趋势补零有界。 */
export async function transactionDateRange(): Promise<StatsRange> {
	const [row] = await asyncDb
		.select({
			min: sql<string>`MIN(${transactions.dateKey})`,
			max: sql<string>`MAX(${transactions.dateKey})`,
		})
		.from(transactions);
	const [start, end] = monthRange(toMonthKey(todayKey()));
	return { start: row?.min ?? start, end: row?.max ?? end };
}

export type TransactionSummary = {
	/** 首笔交易日期（dateKey），空表为 null */
	firstDate: string | null;
	/** 全部交易笔数（无软删除，COUNT(*) 即真实记录数） */
	count: number;
	/** 跟踪金额 = |收入| + |支出| + 转账费折本位币（分）；口径同 incomeSum/expenseSum */
	trackedCents: number;
};

/** 全局记账摘要：起始日 / 笔数 / 跟踪金额（本位币分，全表无 range） */
export async function transactionSummary(): Promise<TransactionSummary> {
	const [row] = await asyncDb
		.select({
			firstDate: sql<string>`MIN(${transactions.dateKey})`,
			count: sql<number>`COUNT(*)`.mapWith(Number),
			trackedCents: sql<number>`
        COALESCE(SUM(CASE WHEN ${transactions.type} = 'income' THEN ${transactions.amountBaseCents} ELSE 0 END), 0)
        + COALESCE(SUM(CASE WHEN ${transactions.type} = 'expense' THEN ${transactions.amountBaseCents} ELSE 0 END), 0)
        + COALESCE(SUM(CASE WHEN ${transactions.type} = 'transfer' THEN CAST(ROUND(${transactions.fee} * ${transactions.exchangeRate} / 1000000.0) AS INTEGER) ELSE 0 END), 0)
      `.mapWith(Number),
		})
		.from(transactions);
	return {
		firstDate: row?.firstDate ?? null,
		count: row?.count ?? 0,
		trackedCents: row?.trackedCents ?? 0,
	};
}

/** 口径与 monthSummary 一致：transfer 不计收支，transfer 的 fee 计支出。均以本位币分计。 */
const incomeSum = () =>
	sql<number>`COALESCE(SUM(${incomeAmount()}), 0)`.mapWith(
		Number,
	);
const expenseSum = () =>
	sql<number>`COALESCE(SUM(${expenseAmount()}), 0)`.mapWith(Number);

const parentCat = alias(categories, "parent_cat");

/**
 * 分类占比：不传 parentId 时按一级分类汇总（子分类归并到父分类）；
 * 传 parentId 时返回该一级分类自身及其子分类的明细汇总（下钻）。
 */
export async function categoryBreakdown(
	range: StatsRange,
	type: BreakdownType,
	parentId?: string | null,
): Promise<CategorySlice[]> {
	const totalExpr = sql<number>`SUM(${transactions.amountBaseCents})`.mapWith(
		Number,
	);
	if (parentId) {
		const rows = await asyncDb
			.select({
				categoryId: categories.id,
				name: categories.name,
				icon: categories.icon,
				color: categories.color,
				total: totalExpr,
			})
			.from(transactions)
			.innerJoin(categories, eq(transactions.categoryId, categories.id))
			.where(
				and(
					inRange(range),
					eq(transactions.type, type),
					sql`(${categories.id} = ${parentId} OR ${categories.parentId} = ${parentId})`,
				),
			)
			.groupBy(categories.id)
			.orderBy(desc(sql`SUM(${transactions.amountBaseCents})`));
		return withPercent(rows);
	}
	const groupId = sql<string>`COALESCE(${parentCat.id}, ${categories.id}, ${UNCATEGORIZED_ID})`;
	const rows = await asyncDb
		.select({
			categoryId: groupId,
			name: sql<string>`COALESCE(${parentCat.name}, ${categories.name}, ${'\u672a\u5206\u7c7b'})`,
			icon: sql<string>`COALESCE(${parentCat.icon}, ${categories.icon}, 'package')`,
			color: sql<string>`COALESCE(${parentCat.color}, ${categories.color}, '#9CA3AF')`,
			total: totalExpr,
		})
		.from(transactions)
		.leftJoin(categories, eq(transactions.categoryId, categories.id))
		.leftJoin(parentCat, eq(categories.parentId, parentCat.id))
		.where(and(inRange(range), eq(transactions.type, type)))
		.groupBy(groupId)
		.orderBy(desc(sql`SUM(${transactions.amountBaseCents})`));
	if (type === 'expense') {
    const [fees] = await asyncDb.select({ total: sql<number>`COALESCE(SUM(${transferFeeAmount()}), 0)`.mapWith(Number) })
      .from(transactions).where(and(inRange(range), eq(transactions.type, 'transfer')));
    if (fees && fees.total > 0) rows.push({ categoryId: TRANSFER_FEES_ID,
      name: '\u8f6c\u8d26\u624b\u7eed\u8d39', icon: 'credit-card', color: '#64748B', total: fees.total });
  }
  return withPercent(rows.sort((a, b) => b.total - a.total));
}

export type CategorySunburstLeaf = {
  id: string;
  label: string;
  color: string;
  total: number;
  /** 占该类型总额的百分比（一位小数） */
  pct: number;
};

export type CategorySunburstGroup = {
  id: string;
  label: string;
  color: string;
  total: number;
  children: CategorySunburstLeaf[];
};

/**
 * 两级分类（一级 → 二级）汇总，供旭日图使用。
 * 没有子分类的一级分类会以自身作为唯一子节点；未分类归到一个兜底父节点。
 */
export async function categorySunburst(
  range: StatsRange,
  type: BreakdownType,
): Promise<CategorySunburstGroup[]> {
  const sunburstParent = alias(categories, 'sunburst_parent');
  const totalExpr = sql<number>`SUM(${transactions.amountBaseCents})`.mapWith(
    Number,
  );
  const parentIdExpr = sql<string>`COALESCE(${sunburstParent.id}, ${categories.id}, ${UNCATEGORIZED_ID})`;
  const parentNameExpr = sql<string>`COALESCE(${sunburstParent.name}, ${categories.name}, '未分类')`;
  const parentColorExpr = sql<string>`COALESCE(${sunburstParent.color}, ${categories.color}, '#9CA3AF')`;
  const childIdExpr = sql<string>`COALESCE(${categories.id}, ${UNCATEGORIZED_ID})`;
  const childNameExpr = sql<string>`COALESCE(${categories.name}, '未分类')`;
  const childColorExpr = sql<string>`COALESCE(${categories.color}, '#9CA3AF')`;

  const rows = await asyncDb
    .select({
      parentId: parentIdExpr,
      parentName: parentNameExpr,
      parentColor: parentColorExpr,
      childId: childIdExpr,
      childName: childNameExpr,
      childColor: childColorExpr,
      total: totalExpr,
    })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(sunburstParent, eq(categories.parentId, sunburstParent.id))
    .where(and(inRange(range), eq(transactions.type, type)))
    .groupBy(
      parentIdExpr,
      parentNameExpr,
      parentColorExpr,
      childIdExpr,
      childNameExpr,
      childColorExpr,
    );

  const groups = new Map<
    string,
    {
      id: string;
      label: string;
      color: string;
      children: Map<string, { id: string; label: string; color: string; total: number }>;
    }
  >();
  for (const row of rows) {
    if (!(row.total > 0)) continue;
    let group = groups.get(row.parentId);
    if (!group) {
      group = {
        id: row.parentId,
        label: row.parentName,
        color: row.parentColor,
        children: new Map(),
      };
      groups.set(row.parentId, group);
    }
    const childKey = `${row.parentId}:${row.childId}`;
    const existing = group.children.get(childKey);
    if (existing) existing.total += row.total;
    else {
      group.children.set(childKey, {
        id: row.childId,
        label: row.childName,
        color: row.childColor,
        total: row.total,
      });
    }
  }

  const built: CategorySunburstGroup[] = [...groups.values()].map((group) => {
    const children = [...group.children.values()]
      .map((child) => ({ ...child, pct: 0 }))
      .sort((a, b) => b.total - a.total);
    const total = children.reduce((sum, child) => sum + child.total, 0);
    return {
      id: group.id,
      label: group.label,
      color: group.color,
      total,
      children,
    };
  });

  if (type === 'expense') {
    const [fees] = await asyncDb
      .select({
        total: sql<number>`COALESCE(SUM(${transferFeeAmount()}), 0)`.mapWith(
          Number,
        ),
      })
      .from(transactions)
      .where(and(inRange(range), eq(transactions.type, 'transfer')));
    if (fees && fees.total > 0) {
      built.push({
        id: TRANSFER_FEES_ID,
        label: '转账手续费',
        color: '#64748B',
        total: fees.total,
        children: [
          {
            id: `${TRANSFER_FEES_ID}__self`,
            label: '转账手续费',
            color: '#64748B',
            total: fees.total,
            pct: 0,
          },
        ],
      });
    }
  }

  built.sort((a, b) => b.total - a.total);
  const grandTotal = built.reduce((sum, group) => sum + group.total, 0);
  return built.map((group) => ({
    ...group,
    children: group.children.map((child) => ({
      ...child,
      pct:
        grandTotal > 0
          ? Math.round((child.total / grandTotal) * 1000) / 10
          : 0,
    })),
  }));
}

/** 收支趋势：SQL 按日聚合后在内存按粒度分组补零（周起始由 dayjs zh-cn 计算） */
export async function trend(
	granularity: TrendGranularity,
	range: StatsRange,
): Promise<TrendPoint[]> {
	const rows = await asyncDb
		.select({
			dateKey: transactions.dateKey,
			income: incomeSum(),
			expense: expenseSum(),
		})
		.from(transactions)
		.where(inRange(range))
		.groupBy(transactions.dateKey)
		.orderBy(asc(transactions.dateKey));
	return buildTrendSeries(rows, granularity, range.start, range.end);
}

export type MonthCompare = { month: string; income: number; expense: number };

/** 最近 n 个月的收入/支出对比（缺失月补零） */
export async function monthlyCompare(n = 6): Promise<MonthCompare[]> {
	const months = monthKeysBack(toMonthKey(todayKey()), n);
	const first = months[0]!;
	const last = months[months.length - 1]!;
	const range: StatsRange = { start: `${first}-01`, end: monthRange(last)[1] };
	const monthExpr = sql<string>`substr(${transactions.dateKey}, 1, 7)`;
	const rows = await asyncDb
		.select({ month: monthExpr, income: incomeSum(), expense: expenseSum() })
		.from(transactions)
		.where(inRange(range))
		.groupBy(monthExpr);
	const map = new Map(rows.map((r) => [r.month, r]));
	return months.map((m) => ({
		month: m,
		income: map.get(m)?.income ?? 0,
		expense: map.get(m)?.expense ?? 0,
	}));
}

export type AccountSlice = {
	id: string;
	name: string;
	icon: string;
	color: string;
	total: number;
	pct: number;
};

/** 账户资产分布：未归档且余额为正的账户 */
export async function accountDistribution(): Promise<AccountSlice[]> {
	const list = await listAccountsWithBalance();
	const positive = list
		.filter((a) => a.balance > 0)
		.map((a) => ({
			id: a.id,
			name: a.name,
			icon: a.icon,
			color: a.color,
			total: a.balance,
		}));
	return withPercent(positive).sort((a, b) => b.total - a.total);
}

/** Compatibility wrapper for callers requesting recent monthly asset values. */
export async function netWorthTrend(n = 6): Promise<NetWorthPoint[]> {
  const end = todayKey();
  const start = dayjs(end).startOf('month').subtract(Math.max(1, n) - 1, 'month').format('YYYY-MM-DD');
  const history = await assetHistory({ start, end }, 'month');
  return history.points.slice(1).map((point) => ({ month: point.dateKey.slice(0, 7), value: point.netWorth }));
}

export type HeatCell = { dateKey: string; expense: number; income: number };

/** Daily income and expense totals for a month; transfer fees count as expense. */
export async function calendarHeatmap(monthKey: string): Promise<HeatCell[]> {
	const [start, end] = monthRange(monthKey);
	return asyncDb
		.select({
			dateKey: transactions.dateKey,
			expense: expenseSum(),
			income: incomeSum(),
		})
		.from(transactions)
		.where(inRange({ start, end: end < todayKey() ? end : todayKey() }))
		.groupBy(transactions.dateKey)
		.orderBy(asc(transactions.dateKey));
}

/** 分类排行（含二级分类独立展示），带全量占比，取前 limit 名 */
export async function categoryRank(
	range: StatsRange,
	type: BreakdownType,
	limit = 10,
): Promise<CategorySlice[]> {
	const rows = await asyncDb
		.select({
			categoryId: categories.id,
			name: categories.name,
			icon: categories.icon,
			color: categories.color,
			total: sql<number>`SUM(${transactions.amountBaseCents})`.mapWith(Number),
		})
		.from(transactions)
		.innerJoin(categories, eq(transactions.categoryId, categories.id))
		.where(and(inRange(range), eq(transactions.type, type)))
		.groupBy(categories.id)
		.orderBy(desc(sql`SUM(${transactions.amountBaseCents})`));
	return withPercent(rows).slice(0, limit);
}
