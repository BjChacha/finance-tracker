import { and, asc, desc, eq, inArray, lt, ne, or } from 'drizzle-orm';
import { asyncDb } from '@/db/async-query';
import { db } from '@/db/client';
import {
  accounts,
  captureAccountMappings,
  captureInbox,
  type CaptureAccountMapping,
  type CaptureInboxRow,
  type CaptureInboxStatus,
  type CaptureMatchKind,
  type NewCaptureInboxRow,
} from '@/db/schema';
import { newId } from '@/lib/id';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export async function listPendingInbox(): Promise<CaptureInboxRow[]> {
  return asyncDb
    .select()
    .from(captureInbox)
    .where(inArray(captureInbox.status, ['pending', 'deferred']))
    .orderBy(desc(captureInbox.occurredAt), desc(captureInbox.updatedAt));
}

export async function listHistoryInbox(limit = 30): Promise<CaptureInboxRow[]> {
  return asyncDb
    .select()
    .from(captureInbox)
    .where(inArray(captureInbox.status, ['confirmed', 'auto_merged', 'dismissed']))
    .orderBy(desc(captureInbox.updatedAt))
    .limit(limit);
}

export async function countPendingInbox(): Promise<number> {
  const rows = await asyncDb
    .select({ id: captureInbox.id })
    .from(captureInbox)
    .where(inArray(captureInbox.status, ['pending', 'deferred']));
  return rows.length;
}

export async function getInboxItemByIdOrStagedId(id: string): Promise<CaptureInboxRow | null> {
  if (!id) return null;
  const rows = await asyncDb
    .select()
    .from(captureInbox)
    .where(or(eq(captureInbox.id, id), eq(captureInbox.stagedId, id)))
    .limit(1);
  return rows[0] ?? null;
}

export async function upsertInboxRow(row: Omit<NewCaptureInboxRow, 'id'> & { id?: string }): Promise<string> {
  const existing = await db
    .select({ id: captureInbox.id })
    .from(captureInbox)
    .where(eq(captureInbox.stagedId, row.stagedId))
    .limit(1);

  if (existing[0]) {
    await db
      .update(captureInbox)
      .set({
        status: row.status,
        channelGroup: row.channelGroup,
        channelLabel: row.channelLabel,
        sourceChannelsJson: row.sourceChannelsJson,
        occurredAt: row.occurredAt,
        amountCents: row.amountCents,
        currency: row.currency,
        direction: row.direction,
        merchant: row.merchant ?? null,
        institution: row.institution ?? null,
        cardLast4: row.cardLast4 ?? null,
        walletHint: row.walletHint ?? null,
        confidence: row.confidence,
        rawPreview: row.rawPreview,
        matchedAccountId: row.matchedAccountId ?? null,
        matchedCategoryId: row.matchedCategoryId ?? null,
        linkedTransactionId: row.linkedTransactionId ?? null,
        aiSuggested: row.aiSuggested ?? 0,
        updatedAt: row.updatedAt,
      })
      .where(eq(captureInbox.id, existing[0].id));
    return existing[0].id;
  }

  const id = row.id ?? newId();
  await db.insert(captureInbox).values({ ...row, id });
  return id;
}

export async function updateInboxStatus(
  id: string,
  status: CaptureInboxStatus,
  linkedTransactionId?: string | null,
): Promise<void> {
  await db
    .update(captureInbox)
    .set({
      status,
      ...(linkedTransactionId === undefined ? {} : { linkedTransactionId }),
      updatedAt: Date.now(),
    })
    .where(eq(captureInbox.id, id));
}

export async function dismissAllPendingInbox(): Promise<number> {
  const pending = await listPendingInbox();
  if (pending.length === 0) return 0;
  await db
    .update(captureInbox)
    .set({ status: 'dismissed', updatedAt: Date.now() })
    .where(inArray(captureInbox.id, pending.map((p) => p.id)));
  return pending.length;
}

/** Auto-prune >30d terminal records and clear rawPreview older than 7d. */
export async function pruneCaptureInbox(nowMs = Date.now()): Promise<void> {
  const rawCutoff = nowMs - SEVEN_DAYS_MS;
  const deleteCutoff = nowMs - THIRTY_DAYS_MS;

  await db
    .update(captureInbox)
    .set({ rawPreview: '' })
    .where(and(lt(captureInbox.occurredAt, rawCutoff), ne(captureInbox.rawPreview, '')));

  await db
    .delete(captureInbox)
    .where(
      and(
        inArray(captureInbox.status, ['confirmed', 'auto_merged', 'dismissed']),
        lt(captureInbox.updatedAt, deleteCutoff),
      ),
    );
}

/* ---------------------------- Account Mappings ---------------------------- */

export type CaptureMappingWithAccount = CaptureAccountMapping & {
  accountName: string;
};

export async function listCaptureMappings(): Promise<CaptureMappingWithAccount[]> {
  return asyncDb
    .select({
      id: captureAccountMappings.id,
      matchKind: captureAccountMappings.matchKind,
      institution: captureAccountMappings.institution,
      matchKey: captureAccountMappings.matchKey,
      accountId: captureAccountMappings.accountId,
      createdAt: captureAccountMappings.createdAt,
      updatedAt: captureAccountMappings.updatedAt,
      accountName: accounts.name,
    })
    .from(captureAccountMappings)
    .innerJoin(accounts, eq(captureAccountMappings.accountId, accounts.id))
    .orderBy(asc(captureAccountMappings.matchKind), desc(captureAccountMappings.updatedAt));
}

export async function listRawCaptureMappings(): Promise<CaptureAccountMapping[]> {
  return asyncDb.select().from(captureAccountMappings);
}

export async function upsertCaptureMapping(input: {
  matchKind: CaptureMatchKind;
  institution?: string | null;
  matchKey: string;
  accountId: string;
}): Promise<string> {
  const matchKey = input.matchKey.trim();
  if (!matchKey) throw new Error('请输入匹配标识');
  if (input.matchKind === 'card_last4' && !/^\d{4}$/.test(matchKey)) {
    throw new Error('卡尾号必须是 4 位数字');
  }
  const institution = input.matchKind === 'card_last4' ? (input.institution?.trim() ?? '') : '';
  const now = Date.now();
  const id = newId();

  await db
    .insert(captureAccountMappings)
    .values({
      id,
      matchKind: input.matchKind,
      institution,
      matchKey,
      accountId: input.accountId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        captureAccountMappings.matchKind,
        captureAccountMappings.institution,
        captureAccountMappings.matchKey,
      ],
      set: {
        accountId: input.accountId,
        updatedAt: now,
      },
    });
  return id;
}

export async function removeCaptureMapping(id: string): Promise<void> {
  await db.delete(captureAccountMappings).where(eq(captureAccountMappings.id, id));
}
