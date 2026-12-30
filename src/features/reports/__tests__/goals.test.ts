import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

jest.mock("expo-crypto", () => {
  let counter = 0;
  return { randomUUID: () => `test-uuid-${++counter}` };
});

jest.mock("@/db/client", () => {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const sqlite = new DatabaseSync(":memory:");
  const { drizzle } = require("drizzle-orm/sqlite-proxy");
  const db = drizzle(
    async (
      query: string,
      params: import("node:sqlite").SQLInputValue[],
      method: string,
    ) => {
      const statement = sqlite.prepare(query);
      statement.setReturnArrays(true);
      if (method === "run") {
        statement.run(...params);
        return { rows: [] };
      }
      return {
        rows:
          method === "get" ? statement.get(...params) : statement.all(...params),
      };
    },
  );
  return { db, sqlite };
});

jest.mock("@/db/settings", () => ({
  getSetting: async (key: string) => {
    const { sqlite } = require("@/db/client");
    const row = sqlite.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
    return row ? JSON.parse(row.value) : null;
  },
  getSettingSync: () => null,
  setSetting: async (key: string, value: unknown) => {
    const { sqlite } = require("@/db/client");
    sqlite
      .prepare(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(key, JSON.stringify(value));
  },
}));

import type { ReportAnalysisItem } from "../analysis-contract";
import {
  adoptReportSuggestion,
  evaluateGoalsForPeriod,
  loadReportGoals,
  nextPeriodKeyFor,
} from "../goals";
import { reportSnapshotSchema, type ReportSnapshot } from "../snapshot";

const sqlite = require("@/db/client")
  .sqlite as import("node:sqlite").DatabaseSync;

function tx(
  id: string,
  type: string,
  amount: number,
  category: string | null,
  date: string,
  extra: { to?: string; fee?: number } = {},
) {
  sqlite
    .prepare(
      `INSERT INTO transactions (id, type, amount, amount_base_cents, currency, exchange_rate,
    fee, account_id, to_account_id, to_amount, category_id, date, date_key, note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      type,
      amount,
      amount,
      "CNY",
      1_000_000,
      extra.fee ?? 0,
      "cash",
      extra.to ?? null,
      extra.to ? amount : null,
      category,
      100,
      date,
      "",
      100,
      100,
    );
}

function snapshot(overrides: Partial<ReportSnapshot> = {}): ReportSnapshot {
  return reportSnapshotSchema.parse({
    period: "month",
    periodKey: "2026-10",
    periodLabel: "2026年10月",
    elapsedDays: 31,
    isPartial: false,
    totals: {
      expenseCents: 35_500,
      incomeCents: 0,
      netCents: -35_500,
      savingsRatePct: null,
      expenseCount: 3,
      activeDays: 3,
      dailyAverageCents: 1_145,
      largestExpenseCents: 20_000,
    },
    comparison: {
      expenseCents: 0,
      incomeCents: 0,
      expenseChangePct: null,
      incomeChangePct: null,
    },
    categories: [
      { id: "food", name: "餐饮", color: "#F59E0B", icon: "utensils", totalCents: 35_000, pct: 98.6 },
      { id: "__other__", name: "其余 2 个分类", color: "#94A3B8", icon: "package", totalCents: 500, pct: 1.4 },
    ],
    series: [],
    weekdayPattern: { weekdayExpenseCents: 0, weekendExpenseCents: 0, weekdayPct: 0, weekendPct: 0 },
    amountBuckets: [],
    topExpenses: [],
    ...overrides,
  });
}

function suggestion(
  title: string,
  actionPlan: ReportAnalysisItem["actionPlan"],
): ReportAnalysisItem {
  return {
    title,
    action: "每天少点一次外卖",
    target: "餐饮 ≤ 300 元",
    impact: "预计省 100 元",
    ...(actionPlan ? { actionPlan } : {}),
  };
}

function budgetRows() {
  return sqlite
    .prepare("SELECT id, period, category_id, amount FROM budgets ORDER BY category_id IS NOT NULL, category_id")
    .all() as { id: string; period: string; category_id: string | null; amount: number }[];
}

beforeAll(() => {
  const directory = join(process.cwd(), "src/db/migrations");
  for (const file of readdirSync(directory)
    .filter((name) => name.endsWith(".sql"))
    .sort())
    sqlite.exec(readFileSync(join(directory, file), "utf8"));
});

beforeEach(() => {
  sqlite.exec(
    "DELETE FROM transactions; DELETE FROM budgets; DELETE FROM settings; DELETE FROM categories; DELETE FROM accounts;",
  );
  sqlite
    .prepare(
      `INSERT INTO accounts (id, name, type, icon, color, initial_balance, currency, rate_to_base, include_in_total, archived, created_at, updated_at)
       VALUES ('cash', 'Cash', 'cash', 'wallet', '#123456', 0, 'CNY', 1000000, 1, 0, 1, 1)`,
    )
    .run();
  sqlite.exec(`INSERT INTO categories (id, name, type, icon, color, parent_id, archived) VALUES
    ('food', '餐饮', 'expense', 'utensils', '#F59E0B', NULL, 0),
    ('coffee', '咖啡', 'expense', 'coffee', '#123456', 'food', 0)`);
});

afterAll(() => sqlite.close());

describe("nextPeriodKeyFor", () => {
  it("advances month, quarter and year keys", () => {
    expect(nextPeriodKeyFor("month", "2026-11")).toBe("2026-12");
    expect(nextPeriodKeyFor("month", "2026-12")).toBe("2027-01");
    expect(nextPeriodKeyFor("quarter", "2026-Q3")).toBe("2026-Q4");
    expect(nextPeriodKeyFor("quarter", "2026-Q4")).toBe("2027-Q1");
    expect(nextPeriodKeyFor("year", "2026")).toBe("2027");
  });
});

describe("adoptReportSuggestion", () => {
  it("writes a total budget for the next period and records the goal", async () => {
    const result = await adoptReportSuggestion(
      snapshot(),
      suggestion("下月总预算", {
        kind: "set_total_budget",
        targetCents: 100_000,
        metric: "amount",
      }),
      1234,
    );
    expect(result.budgetApplied).toBe(true);
    expect(result.budgetError).toBeUndefined();
    expect(result.goal).toMatchObject({
      sourcePeriod: "month",
      sourcePeriodKey: "2026-10",
      targetPeriod: "month",
      targetPeriodKey: "2026-11",
      title: "下月总预算",
      categoryId: null,
      categoryName: null,
      metric: "amount",
      targetCents: 100_000,
      baselineCents: 35_500,
      budgetId: result.goal.budgetId,
      createdAt: 1234,
    });
    expect(result.goal.budgetId).toBeTruthy();
    expect(budgetRows()).toEqual([
      { id: result.goal.budgetId, period: "month", category_id: null, amount: 100_000 },
    ]);
    const store = await loadReportGoals();
    expect(Object.keys(store)).toEqual([result.goal.id]);
    expect(store[result.goal.id]).toEqual(result.goal);
  });

  it("resolves a category name to its real id and upserts the next period category budget", async () => {
    sqlite
      .prepare(
        `INSERT INTO budgets (id, period, category_id, amount, alert_pct, enabled, created_at, updated_at)
         VALUES ('total', 'month', NULL, 200_000, 80, 1, 1, 1)`,
      )
      .run();
    const first = await adoptReportSuggestion(
      snapshot(),
      suggestion("餐饮预算", {
        kind: "set_category_budget",
        categoryName: "餐饮",
        targetCents: 30_000,
        metric: "amount",
      }),
      1000,
    );
    expect(first.budgetApplied).toBe(true);
    expect(first.goal.categoryId).toBe("food");
    expect(first.goal.categoryName).toBe("餐饮");
    expect(first.goal.baselineCents).toBe(35_000);
    expect(first.goal.targetPeriodKey).toBe("2026-11");
    const foodRows = budgetRows().filter((row) => row.category_id === "food");
    expect(foodRows).toHaveLength(1);
    expect(foodRows[0]?.period).toBe("month");
    expect(foodRows[0]?.amount).toBe(30_000);

    // Adopting the same target again updates in place instead of duplicating the store entry.
    const second = await adoptReportSuggestion(
      snapshot(),
      suggestion("餐饮预算", {
        kind: "set_category_budget",
        categoryName: "餐饮",
        targetCents: 25_000,
        metric: "amount",
      }),
      2000,
    );
    expect(second.goal.id).toBe(first.goal.id);
    expect(await loadReportGoals()).toEqual({ [second.goal.id]: second.goal });
    const updated = budgetRows().filter((row) => row.category_id === "food");
    expect(updated).toHaveLength(1);
    expect(updated[0]?.amount).toBe(25_000);
  });

  it("refuses aggregated tail categories and falls back to tracking only", async () => {
    const result = await adoptReportSuggestion(
      snapshot(),
      suggestion("其余分类上限", {
        kind: "set_category_budget",
        categoryName: "其余 2 个分类",
        targetCents: 10_000,
        metric: "amount",
      }),
      1000,
    );
    expect(result.budgetApplied).toBe(false);
    expect(result.goal.categoryId).toBeNull();
    expect(result.goal.categoryName).toBeNull();
    expect(budgetRows()).toEqual([]);
  });

  it("tracks count goals without touching budgets", async () => {
    const result = await adoptReportSuggestion(
      snapshot(),
      suggestion("少喝咖啡", {
        kind: "track_goal",
        categoryName: "餐饮",
        targetCount: 2,
        metric: "count",
      }),
      1000,
    );
    expect(result.budgetApplied).toBe(false);
    expect(result.goal).toMatchObject({
      categoryId: "food",
      categoryName: "餐饮",
      metric: "count",
      targetCount: 2,
      baselineCents: 35_000,
    });
    expect(result.goal.targetCents).toBeUndefined();
    expect(budgetRows()).toEqual([]);
  });

  it("keeps the goal when the budget envelope rejects the write", async () => {
    // No total budget exists, so a category budget is rejected by envelope validation.
    const result = await adoptReportSuggestion(
      snapshot(),
      suggestion("餐饮预算", {
        kind: "set_category_budget",
        categoryName: "餐饮",
        targetCents: 30_000,
        metric: "amount",
      }),
      1000,
    );
    expect(result.budgetApplied).toBe(false);
    expect(result.budgetError).toContain("总预算");
    expect(budgetRows()).toEqual([]);
    expect(Object.keys(await loadReportGoals())).toEqual([result.goal.id]);
  });
});

describe("evaluateGoalsForPeriod", () => {
  it("evaluates adopted goals against the target period's transactions", async () => {
    const source = snapshot();
    await adoptReportSuggestion(
      source,
      suggestion("total", {
        kind: "set_total_budget",
        targetCents: 25_000,
        metric: "amount",
      }),
      1,
    );
    await adoptReportSuggestion(
      source,
      suggestion("food count", {
        kind: "track_goal",
        categoryName: "餐饮",
        targetCount: 2,
        metric: "count",
      }),
      2,
    );
    await adoptReportSuggestion(
      source,
      suggestion("food amount", {
        kind: "track_goal",
        categoryName: "餐饮",
        targetCents: 15_000,
        metric: "amount",
      }),
      3,
    );

    tx("n1", "expense", 15_000, "food", "2026-11-02");
    tx("n2", "expense", 5_000, "coffee", "2026-11-05");
    tx("n3", "income", 99_000, null, "2026-11-06");

    const outcomes = await evaluateGoalsForPeriod("month", "2026-11", {
      start: "2026-11-01",
      end: "2026-11-30",
    });
    expect(outcomes.map((row) => row.title)).toEqual([
      "total",
      "food count",
      "food amount",
    ]);
    expect(outcomes[0]).toMatchObject({
      metric: "amount",
      targetCents: 25_000,
      actualCents: 20_000,
      achieved: true,
      savedCents: 5_000,
    });
    expect(outcomes[1]).toMatchObject({
      categoryId: "food",
      metric: "count",
      targetCount: 2,
      actualCents: 20_000,
      actualCount: 2,
      baselineCents: 35_000,
      achieved: true,
      savedCents: 15_000,
    });
    expect(outcomes[2]).toMatchObject({
      categoryId: "food",
      metric: "amount",
      targetCents: 15_000,
      actualCents: 20_000,
      achieved: false,
      savedCents: 0,
    });

    await expect(
      evaluateGoalsForPeriod("month", "2026-12", {
        start: "2026-12-01",
        end: "2026-12-31",
      }),
    ).resolves.toEqual([]);
  });
});
