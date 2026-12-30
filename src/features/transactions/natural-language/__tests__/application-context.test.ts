import { createApplicationContext } from "../application-context";
import type { AccountType } from "@/db/account-types";

const now = new Date("2026-10-18T12:00:00+08:00");
const categories = [
  {
    id: "food",
    name: "Food",
    type: "expense" as const,
    parentId: null,
    archived: 0,
  },
  {
    id: "lunch",
    name: "Lunch",
    type: "expense" as const,
    parentId: "food",
    archived: 0,
  },
];

it("uses current IDs and keeps identically named accounts distinct", () => {
  const result = createApplicationContext(
    [
      { id: "cash-1", name: "Cash", type: "cash", currency: "CNY", archived: 0 },
      { id: "cash-2", name: "Cash", type: "bank", currency: "USD", archived: 0 },
      { id: "old", name: "Old", type: "bank", currency: "CNY", archived: 1 },
    ],
    categories,
    now,
  );
  expect(result.context.accounts.map((row) => row.id)).toEqual([
    "cash-1",
    "cash-2",
  ]);
  expect(result.context.categories.map((row) => row.id)).toEqual([
    "food",
    "lunch",
  ]);
  expect(result.accountCurrencies.get("cash-2")).toBe("USD");
  expect(result.context.now).toBe(now.toISOString());
});

it("exposes normalized account type and currency and normalizes unsupported types", () => {
  const result = createApplicationContext(
    [
      {
        id: "cmb",
        name: "招行信用卡",
        type: "credit_card",
        currency: "USD",
        archived: 0,
      },
      {
        id: "bank",
        name: "招商银行",
        type: "bank",
        currency: "CNY",
        archived: 0,
      },
      {
        id: "legacy",
        name: "旧类型",
        type: "credit" as AccountType,
        currency: "CNY",
        archived: 0,
      },
      {
        id: "weird",
        name: "未知类型",
        type: "mystery" as AccountType,
        currency: "CNY",
        archived: 0,
      },
      {
        id: "old",
        name: "已归档",
        type: "credit_card",
        currency: "USD",
        archived: 1,
      },
    ],
    categories,
    now,
  );
  expect(result.context.accounts).toEqual([
    { id: "cmb", name: "招行信用卡", type: "credit_card", currency: "USD" },
    { id: "bank", name: "招商银行", type: "bank", currency: "CNY" },
    { id: "legacy", name: "旧类型", type: "credit_card", currency: "CNY" },
    { id: "weird", name: "未知类型", type: "other", currency: "CNY" },
  ]);
});

it("excludes archived, orphaned, cyclic and cross-type category ancestry", () => {
  const result = createApplicationContext(
    [],
    [
      ...categories,
      { id: "old", name: "Old", type: "expense", parentId: null, archived: 1 },
      {
        id: "child",
        name: "Child",
        type: "expense",
        parentId: "old",
        archived: 0,
      },
      {
        id: "orphan",
        name: "Orphan",
        type: "expense",
        parentId: "missing",
        archived: 0,
      },
      {
        id: "cycle",
        name: "Cycle",
        type: "expense",
        parentId: "cycle",
        archived: 0,
      },
      {
        id: "wrong",
        name: "Wrong",
        type: "income",
        parentId: "food",
        archived: 0,
      },
    ],
    now,
  );
  expect(result.context.categories.map((row) => row.id)).toEqual([
    "food",
    "lunch",
  ]);
});
