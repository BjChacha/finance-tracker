import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

jest.mock('@/db/client', () => {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const sqlite = new DatabaseSync(':memory:');
  const { drizzle } = require('drizzle-orm/sqlite-proxy');
  const db = drizzle(
    async (
      query: string,
      params: import('node:sqlite').SQLInputValue[],
      method: string,
    ) => {
      const statement = sqlite.prepare(query);
      statement.setReturnArrays(true);
      if (method === 'run') {
        statement.run(...params);
        return { rows: [] };
      }
      return {
        rows:
          method === 'get' ? statement.get(...params) : statement.all(...params),
      };
    },
  );
  return { db, sqlite, withTransaction: (fn: () => Promise<unknown>) => fn() };
});

jest.mock('@/lib/id', () => {
  let sequence = 0;
  return { newId: () => `test-project-${++sequence}` };
});

import {
  assignTransactionsToProject,
  createProject,
  getProjectDetailStats,
  listClusterableTransactions,
  listProjectsWithStats,
  listUnlinkedTransactions,
  updateProject,
} from '../repository';

const sqlite = require('@/db/client')
  .sqlite as import('node:sqlite').DatabaseSync;

const TODAY = '2026-10-18';

type SeedTx = {
  id: string;
  type: 'expense' | 'income' | 'transfer';
  amount: number;
  currency?: string;
  exchangeRate?: number;
  amountBaseCents?: number;
  fee?: number;
  accountId?: string;
  toAccountId?: string | null;
  toAmount?: number | null;
  categoryId?: string | null;
  projectId?: string | null;
  recurringRuleId?: string | null;
  dateKey: string;
  note?: string;
};

function transaction(tx: SeedTx) {
  const currency = tx.currency ?? 'CNY';
  const exchangeRate = tx.exchangeRate ?? 1_000_000;
  sqlite
    .prepare(
      `INSERT INTO transactions (id, type, amount, currency, exchange_rate, amount_base_cents,
        fee, account_id, to_account_id, to_amount, category_id, project_id, recurring_rule_id,
        date, date_key, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      tx.id,
      tx.type,
      tx.amount,
      currency,
      exchangeRate,
      tx.amountBaseCents ?? tx.amount,
      tx.fee ?? 0,
      tx.accountId ?? 'cash',
      tx.toAccountId ?? null,
      tx.toAmount ?? (tx.type === 'transfer' ? tx.amount : null),
      tx.categoryId ?? null,
      tx.projectId ?? null,
      tx.recurringRuleId ?? null,
      Date.parse(`${tx.dateKey}T12:00:00Z`),
      tx.dateKey,
      tx.note ?? '',
      100,
      100,
    );
}

function seedReferenceData() {
  const insertAccount = sqlite.prepare(`INSERT INTO accounts
    (id, name, type, icon, color, initial_balance, currency, rate_to_base, include_in_total, archived, created_at, updated_at)
    VALUES (?, ?, 'cash', 'wallet', '#123456', 0, ?, 1000000, 1, 0, 1, 1)`);
  insertAccount.run('cash', '现金', 'CNY');
  insertAccount.run('jpy', '日元现金', 'JPY');
  sqlite.exec(`INSERT INTO categories (id, name, type, icon, color, parent_id, archived) VALUES
    ('travel', '旅行', 'expense', 'plane', '#222222', NULL, 0),
    ('flights', '机票', 'expense', 'plane', '#333333', 'travel', 0),
    ('hotel', '住宿', 'expense', 'house', '#444444', NULL, 0),
    ('food', '餐饮', 'expense', 'utensils', '#555555', NULL, 0),
    ('salary', '工资', 'income', 'wallet', '#666666', NULL, 0)`);
  sqlite.exec(`INSERT INTO projects
    (id, name, icon, color, sort_order, archived, status, start_date_key, end_date_key, budget_cents, created_at, updated_at)
    VALUES
    ('p_trip', '日本旅行', 'plane', '#F97316', 1, 0, 'active', '2026-10-01', '2026-10-05', 500000, 1, 1),
    ('p_done', '装修', 'house', '#3B82F6', 2, 0, 'completed', NULL, NULL, NULL, 2, 2),
    ('p_arch', '归档项目', 'package', '#9CA3AF', 3, 1, 'active', NULL, NULL, NULL, 3, 3)`);

  transaction({
    id: 't1',
    type: 'expense',
    amount: 10_000,
    currency: 'JPY',
    exchangeRate: 4_800,
    amountBaseCents: 48_000,
    categoryId: 'flights',
    projectId: 'p_trip',
    dateKey: '2026-10-02',
    note: '机票',
  });
  transaction({
    id: 't2',
    type: 'expense',
    amount: 120_000,
    categoryId: 'hotel',
    projectId: 'p_trip',
    dateKey: '2026-10-03',
    note: '酒店',
  });
  transaction({
    id: 't3',
    type: 'transfer',
    amount: 100_000,
    fee: 1_500,
    toAccountId: 'jpy',
    toAmount: 20_000,
    projectId: 'p_trip',
    dateKey: '2026-10-04',
  });
  transaction({
    id: 't4',
    type: 'income',
    amount: 50_000,
    categoryId: 'salary',
    projectId: 'p_trip',
    dateKey: '2026-10-05',
  });

  // 未归集 / 可聚类交易
  transaction({ id: 'c1', type: 'expense', amount: 3_000, currency: 'JPY', categoryId: 'food', dateKey: '2026-10-10', note: '大阪拉面' });
  transaction({ id: 'c2', type: 'expense', amount: 2_000, currency: 'JPY', categoryId: 'food', dateKey: '2026-10-12', note: '大阪咖啡' });
  transaction({ id: 'c3', type: 'expense', amount: 5_000, categoryId: 'food', dateKey: '2026-10-11', recurringRuleId: 'r1', note: '周期' });
  transaction({ id: 'c4', type: 'expense', amount: 9_000, categoryId: 'food', dateKey: '2025-12-01', note: '太早' });
}

beforeAll(() => {
  const directory = join(process.cwd(), 'src/db/migrations');
  for (const file of readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort())
    sqlite.exec(readFileSync(join(directory, file), 'utf8'));
});

beforeEach(() => {
  sqlite.exec(
    'DELETE FROM transactions; DELETE FROM project_reports; DELETE FROM projects; DELETE FROM accounts; DELETE FROM categories;',
  );
  seedReferenceData();
});

afterAll(() => sqlite.close());

describe('listProjectsWithStats', () => {
  it('聚合每个项目的笔数、支出/收入、日期跨度与币种构成（含已归档项目）', async () => {
    const rows = await listProjectsWithStats();
    expect(rows.map((row) => row.id)).toEqual(['p_trip', 'p_done', 'p_arch']);

    const trip = rows[0]!;
    expect(trip.txCount).toBe(4);
    expect(trip.expenseBaseCents).toBe(169_500);
    expect(trip.incomeBaseCents).toBe(50_000);
    expect(trip.minDateKey).toBe('2026-10-02');
    expect(trip.maxDateKey).toBe('2026-10-05');
    expect(trip.latestDateKey).toBe('2026-10-05');
    // 外币优先作为主币种，供 auto-tag 规则 2 使用
    expect(trip.dominantCurrency).toBe('JPY');
    expect(trip.currencies).toEqual([
      { currency: 'CNY', totalCents: 121_500 },
      { currency: 'JPY', totalCents: 48_000 },
    ]);

    const done = rows[1]!;
    expect(done.txCount).toBe(0);
    expect(done.expenseBaseCents).toBe(0);
    expect(done.minDateKey).toBeNull();
    expect(done.dominantCurrency).toBeNull();
    expect(done.currencies).toEqual([]);
  });
});

describe('createProject / updateProject', () => {
  it('支持状态、起止日期与预算，并在更新时保留未提供的字段', async () => {
    const id = await createProject({
      name: '云南旅行',
      icon: 'plane',
      color: '#F97316',
      status: 'active',
      startDateKey: '2026-10-01',
      endDateKey: '2026-10-07',
      budgetCents: 800_000,
    });
    const created = await sqlite.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>;
    expect(created.status).toBe('active');
    expect(created.start_date_key).toBe('2026-10-01');
    expect(created.end_date_key).toBe('2026-10-07');
    expect(created.budget_cents).toBe(800_000);

    await updateProject(id, { name: '云南旅行', icon: 'plane', color: '#F97316', status: 'completed' });
    const afterToggle = await sqlite.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>;
    expect(afterToggle.status).toBe('completed');
    expect(afterToggle.start_date_key).toBe('2026-10-01');
    expect(afterToggle.budget_cents).toBe(800_000);

    await updateProject(id, {
      name: '云南旅行',
      icon: 'plane',
      color: '#F97316',
      status: 'active',
      startDateKey: null,
      endDateKey: null,
      budgetCents: null,
    });
    const cleared = await sqlite.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>;
    expect(cleared.status).toBe('active');
    expect(cleared.start_date_key).toBeNull();
    expect(cleared.end_date_key).toBeNull();
    expect(cleared.budget_cents).toBeNull();
  });

  it('创建时缺省为进行中且可空字段为 null；非法日期/负预算被归零', async () => {
    const id = await createProject({
      name: '默认项目',
      icon: 'briefcase',
      color: '#3B82F6',
      startDateKey: '2026-13-99',
      budgetCents: -100,
    });
    const row = await sqlite.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>;
    expect(row.status).toBe('active');
    expect(row.start_date_key).toBeNull();
    expect(row.end_date_key).toBeNull();
    expect(row.budget_cents).toBeNull();
  });
});

describe('assignTransactionsToProject', () => {
  it('批量归集与取消归集，并拒绝不存在的项目', async () => {
    await expect(assignTransactionsToProject(['c1', 'c1'], 'p_trip')).resolves.toBe(1);
    expect(
      (await sqlite.prepare('SELECT project_id FROM transactions WHERE id = ?').get('c1') as { project_id: string }).project_id,
    ).toBe('p_trip');

    await expect(assignTransactionsToProject(['c1', 'missing'], null)).resolves.toBe(1);
    expect(
      (await sqlite.prepare('SELECT project_id FROM transactions WHERE id = ?').get('c1') as { project_id: string | null }).project_id,
    ).toBeNull();

    await expect(assignTransactionsToProject([], 'p_trip')).resolves.toBe(0);
    await expect(assignTransactionsToProject(['c2'], 'nope')).rejects.toThrow('Project not found');
  });
});

describe('listClusterableTransactions / listUnlinkedTransactions', () => {
  it('只返回近 180 天、未归集且非周期规则生成的交易', async () => {
    const rows = await listClusterableTransactions({ today: TODAY });
    expect(rows.map((row) => row.id)).toEqual(['c1', 'c2']);
    expect(rows[0]).toMatchObject({
      id: 'c1',
      dateKey: '2026-10-10',
      currency: 'JPY',
      categoryName: '餐饮',
      parentCategoryName: null,
      amountBaseCents: 3_000,
    });
  });

  it('快速选择器包含未归集的周期交易', async () => {
    const rows = await listUnlinkedTransactions();
    expect(rows.map((row) => row.id)).toEqual(['c2', 'c3', 'c1', 'c4']);
    expect(rows[0]!.projectId).toBeNull();
    expect(rows[0]!.parentCategoryName).toBeNull();
  });
});

describe('getProjectDetailStats', () => {
  it('返回分类构成（二级归并到父类）、每日曲线、币种构成、Top 支出与关联交易', async () => {
    const stats = await getProjectDetailStats('p_trip');
    expect(stats).not.toBeNull();
    const detail = stats!;

    expect(detail.project.id).toBe('p_trip');
    expect(detail.txCount).toBe(4);
    expect(detail.expenseBaseCents).toBe(169_500);
    expect(detail.incomeBaseCents).toBe(50_000);
    expect(detail.durationDays).toBe(5);
    expect(detail.dailyAverageCents).toBe(33_900);
    expect(detail.startDateKey).toBe('2026-10-01');
    expect(detail.endDateKey).toBe('2026-10-05');
    expect(detail.transactionMinDateKey).toBe('2026-10-02');
    expect(detail.transactionMaxDateKey).toBe('2026-10-05');

    expect(detail.categories).toEqual([
      { id: 'hotel', name: '住宿', color: '#444444', icon: 'house', totalCents: 120_000, pct: 70.8 },
      { id: 'travel', name: '旅行', color: '#222222', icon: 'plane', totalCents: 48_000, pct: 28.3 },
      { id: '__transfer_fees__', name: '转账手续费', color: '#64748B', icon: 'arrow-left-right', totalCents: 1_500, pct: 0.9 },
    ]);

    expect(detail.dailySeries.map((point) => [point.dateKey, point.label, point.detailLabel, point.expenseCents])).toEqual([
      ['2026-10-01', '1', 'Day 1', 0],
      ['2026-10-02', '2', 'Day 2', 48_000],
      ['2026-10-03', '3', 'Day 3', 120_000],
      ['2026-10-04', '4', 'Day 4', 1_500],
      ['2026-10-05', '5', 'Day 5', 0],
    ]);

    expect(detail.currencies).toEqual([
      { currency: 'CNY', totalCents: 121_500, amountCents: 121_500, txCount: 2 },
      { currency: 'JPY', totalCents: 48_000, amountCents: 10_000, txCount: 1 },
    ]);

    expect(detail.topExpenses.map((item) => [item.id, item.categoryName, item.amountBaseCents])).toEqual([
      ['t2', '住宿', 120_000],
      ['t1', '旅行', 48_000],
    ]);

    expect(detail.transactions.map((tx) => tx.id)).toEqual(['t4', 't3', 't2', 't1']);
    expect(detail.transactions[3]).toMatchObject({
      id: 't1',
      projectName: '日本旅行',
      projectIcon: 'plane',
      projectColor: '#F97316',
      accountName: '现金',
      tags: [],
    });
  });

  it('项目不存在时返回 null；无交易项目生成单日空曲线', async () => {
    await expect(getProjectDetailStats('missing')).resolves.toBeNull();
    const detail = await getProjectDetailStats('p_done');
    expect(detail).not.toBeNull();
    expect(detail!.txCount).toBe(0);
    expect(detail!.dailySeries).toEqual([]);
    expect(detail!.durationDays).toBe(1);
    expect(detail!.dailyAverageCents).toBe(0);
  });
});
