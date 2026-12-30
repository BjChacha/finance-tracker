import { asc } from "drizzle-orm";
import { db } from "@/db/client";
import { accounts, categories } from "@/db/schema";
import { listActiveProjectsForAutoTag } from "@/features/projects/repository";
import { createApplicationContext } from "./application-context";

/** Only reads candidate metadata; neither balances nor transactions are needed for inference. */
export async function loadNaturalLanguageContext() {
  const [accountRows, categoryRows, activeProjects] = await Promise.all([
    db
      .select({
        id: accounts.id,
        name: accounts.name,
        type: accounts.type,
        archived: accounts.archived,
        currency: accounts.currency,
      })
      .from(accounts)
      .orderBy(asc(accounts.sortOrder), asc(accounts.id)),
    db
      .select({
        id: categories.id,
        name: categories.name,
        type: categories.type,
        parentId: categories.parentId,
        archived: categories.archived,
      })
      .from(categories)
      .orderBy(asc(categories.sortOrder), asc(categories.id)),
    listActiveProjectsForAutoTag(),
  ]);
  return { ...createApplicationContext(accountRows, categoryRows), activeProjects };
}
