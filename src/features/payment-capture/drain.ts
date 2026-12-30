import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { db } from '@/db/client';
import { accounts, categorizationRules, transactions, type CaptureInboxRow } from '@/db/schema';
import { matchTransaction } from '@/features/rules';
import { createTransaction } from '@/features/transactions/repository';
import { AUTO_CAPTURE_TAG } from '@/features/transactions/tags';
import { matchCaptureAccount } from './account-matcher';
import { defaultCaptureAiFallback } from './ai-fallback';
import { loadCaptureConfig } from './config';
import { TIER_B_DEDUP_WINDOW_MS, findDuplicateTransaction } from './dedup';
import {
  ackNativeDrainedEvents,
  drainNativeStagedEvents,
  isNotificationListenerEnabled,
  isPaymentCaptureSupported,
  requestListenerRebind,
  syncNativeRuntimeConfig,
  type NativeStagedCaptureEvent,
} from './native';
import {
  getInboxItemByIdOrStagedId,
  listRawCaptureMappings,
  pruneCaptureInbox,
  updateInboxStatus,
  upsertInboxRow,
} from './repository';
import { captureDirectionToTxType } from './types';

export type DrainSummary = {
  drainedCount: number;
  autoMergedCount: number;
  quickCommittedCount: number;
  newPendingCount: number;
};

let activeDrain: Promise<DrainSummary> | null = null;

/** Pushes settings + account/mapping/rule snapshot to Kotlin for zero-RN filtering & quick-confirm gating. */
export async function syncCaptureRuntimeConfig(): Promise<boolean> {
  if (!isPaymentCaptureSupported()) return false;
  const [config, activeAccounts, mappings, rules] = await Promise.all([
    loadCaptureConfig(),
    db
      .select({
        id: accounts.id,
        name: accounts.name,
        type: accounts.type,
        currency: accounts.currency,
      })
      .from(accounts)
      .where(eq(accounts.archived, 0)),
    listRawCaptureMappings(),
    db
      .select({
        keyword: categorizationRules.keyword,
        matchType: categorizationRules.matchType,
        amountMin: categorizationRules.amountMin,
        amountMax: categorizationRules.amountMax,
        categoryId: categorizationRules.categoryId,
      })
      .from(categorizationRules)
      .where(eq(categorizationRules.enabled, 1))
      .orderBy(asc(categorizationRules.position), asc(categorizationRules.createdAt)),
  ]);

  return syncNativeRuntimeConfig({
    enabled: config.enabled,
    enabledPackages: config.enabledPackages,
    notificationQuickConfirm: config.notificationQuickConfirm,
    accounts: activeAccounts,
    mappings: mappings.map((m) => ({
      matchKind: m.matchKind,
      institution: m.institution,
      matchKey: m.matchKey,
      accountId: m.accountId,
    })),
    rules: rules.map((r) => ({
      keyword: r.keyword,
      matchType: r.matchType,
      amountMin: r.amountMin,
      amountMax: r.amountMax,
      categoryId: r.categoryId,
    })),
  });
}

/** Commits one inbox row to `transactions` idempotently using `clientTag = 'capture:<stagedId>'`. */
export async function commitCaptureInboxItem(
  row: Pick<
    CaptureInboxRow,
    | 'id'
    | 'stagedId'
    | 'direction'
    | 'amountCents'
    | 'currency'
    | 'occurredAt'
    | 'merchant'
    | 'channelLabel'
    | 'matchedAccountId'
    | 'matchedCategoryId'
  >,
  overrides?: { accountId?: string; categoryId?: string; note?: string },
): Promise<string> {
  const accountId = overrides?.accountId ?? row.matchedAccountId;
  const categoryId = overrides?.categoryId ?? row.matchedCategoryId;
  if (!accountId) throw new Error('请选择账户');
  if (!categoryId) throw new Error('请选择分类');

  const txId = await createTransaction({
    type: captureDirectionToTxType(row.direction),
    amount: row.amountCents,
    currency: row.currency,
    accountId,
    categoryId,
    date: row.occurredAt,
    note: overrides?.note ?? row.merchant ?? row.channelLabel,
    tags: [AUTO_CAPTURE_TAG],
    clientTag: `capture:${row.stagedId}`,
    categorySource: 'rule',
  });
  await updateInboxStatus(row.id, 'confirmed', txId);
  return txId;
}

async function performDrain(): Promise<DrainSummary> {
  const summary: DrainSummary = {
    drainedCount: 0,
    autoMergedCount: 0,
    quickCommittedCount: 0,
    newPendingCount: 0,
  };
  if (!isPaymentCaptureSupported()) return summary;

  // Keep native snapshot fresh on every foreground drain.
  await syncCaptureRuntimeConfig();

  // If permission is granted but Android unbound the service, nudge rebind safely.
  if (isNotificationListenerEnabled()) {
    requestListenerRebind();
  }

  const staged = drainNativeStagedEvents();
  if (staged.length === 0) {
    await pruneCaptureInbox();
    return summary;
  }

  const [config, activeAccounts, mappings, enabledRules] = await Promise.all([
    loadCaptureConfig(),
    db
      .select({
        id: accounts.id,
        name: accounts.name,
        type: accounts.type,
        currency: accounts.currency,
        archived: accounts.archived,
      })
      .from(accounts)
      .where(eq(accounts.archived, 0)),
    listRawCaptureMappings(),
    db
      .select()
      .from(categorizationRules)
      .where(eq(categorizationRules.enabled, 1))
      .orderBy(asc(categorizationRules.position), asc(categorizationRules.createdAt)),
  ]);

  const minTime = Math.min(...staged.map((e) => e.occurredAt)) - TIER_B_DEDUP_WINDOW_MS;
  const maxTime = Math.max(...staged.map((e) => e.occurredAt)) + TIER_B_DEDUP_WINDOW_MS;
  const recentTxs = await db
    .select({
      id: transactions.id,
      type: transactions.type,
      amount: transactions.amount,
      currency: transactions.currency,
      date: transactions.date,
      clientTag: transactions.clientTag,
      note: transactions.note,
    })
    .from(transactions)
    .where(and(gte(transactions.date, minTime), lte(transactions.date, maxTime)));

  const activeAccountIds = new Set(activeAccounts.map((a) => a.id));
  const ackIds: string[] = [];

  for (const event of staged) {
    try {
      await processSingleStagedEvent(
        event,
        config.aiFallbackEnabled,
        activeAccounts,
        activeAccountIds,
        mappings,
        enabledRules,
        recentTxs,
        summary,
      );
      ackIds.push(event.id);
      summary.drainedCount += 1;
    } catch (error) {
      console.warn('[payment-capture] Failed to drain staged event', event.id, error);
    }
  }

  if (ackIds.length > 0) {
    ackNativeDrainedEvents(ackIds);
  }
  await pruneCaptureInbox();
  return summary;
}

async function processSingleStagedEvent(
  event: NativeStagedCaptureEvent,
  aiFallbackEnabled: boolean,
  activeAccounts: Array<{
    id: string;
    name: string;
    type: CaptureAccountType;
    currency: string;
    archived: number;
  }>,
  activeAccountIds: Set<string>,
  mappings: Awaited<ReturnType<typeof listRawCaptureMappings>>,
  enabledRules: Array<typeof categorizationRules.$inferSelect>,
  recentTxs: Array<{
    id: string;
    type: 'expense' | 'income' | 'transfer';
    amount: number;
    currency: string;
    date: number;
    clientTag: string | null;
    note: string;
  }>,
  summary: DrainSummary,
): Promise<void> {
  const existing = await getInboxItemByIdOrStagedId(event.id);
  if (existing && (existing.status === 'confirmed' || existing.status === 'auto_merged')) {
    return;
  }

  const now = Date.now();
  const baseRow = {
    stagedId: event.id,
    sourcePackage: event.sourcePackage,
    channelGroup: event.channelGroup,
    channelLabel: event.channelLabel,
    sourceChannelsJson: JSON.stringify(event.sourceChannels),
    occurredAt: event.occurredAt,
    amountCents: event.amountCents,
    currency: event.currency,
    direction: event.direction,
    merchant: event.merchant,
    institution: event.institution,
    cardLast4: event.cardLast4,
    walletHint: event.walletHint,
    confidence: event.confidence,
    rawPreview: event.rawPreview,
    matchedAccountId: event.matchedAccountId,
    matchedCategoryId: event.matchedCategoryId,
    aiSuggested: existing?.aiSuggested ?? 0,
    createdAt: event.createdAt,
    updatedAt: now,
  };

  if (event.status === 'dismissed') {
    await upsertInboxRow({ ...baseRow, status: 'dismissed' });
    return;
  }

  // Tier-B late-arrival dedup against existing transactions.
  const dup = findDuplicateTransaction(
    {
      stagedId: event.id,
      occurredAt: event.occurredAt,
      amountCents: event.amountCents,
      currency: event.currency,
      direction: event.direction,
      channelGroup: event.channelGroup,
      sourcePackage: event.sourcePackage,
      cardLast4: event.cardLast4,
      walletHint: event.walletHint,
    },
    recentTxs,
  );
  if (dup) {
    await upsertInboxRow({
      ...baseRow,
      status: 'auto_merged',
      linkedTransactionId: dup.transactionId,
    });
    summary.autoMergedCount += 1;
    return;
  }

  // Optional Stage-3 AI fallback: strictly OFF by default, only invoked for confidence === 'low'.
  let merchant = event.merchant;
  let amountCents = event.amountCents;
  let currency = event.currency;
  let direction = event.direction;
  let cardLast4 = event.cardLast4;
  let aiSuggested = existing?.aiSuggested ?? 0;

  if (aiFallbackEnabled && event.confidence === 'low' && aiSuggested === 0) {
    const ai = await defaultCaptureAiFallback(event.rawPreview);
    if (ai) {
      merchant = ai.merchant ?? merchant;
      amountCents = ai.amountCents ?? amountCents;
      currency = ai.currency ?? currency;
      direction = ai.direction ?? direction;
      cardLast4 = ai.cardLast4 ?? cardLast4;
      aiSuggested = 1;
    }
  }

  const accountMatch = matchCaptureAccount(
    {
      institution: event.institution,
      cardLast4,
      walletHint: event.walletHint,
    },
    activeAccounts,
    mappings,
  );
  const matchedAccountId =
    accountMatch.matchedAccountId ??
    (event.matchedAccountId && activeAccountIds.has(event.matchedAccountId)
      ? event.matchedAccountId
      : null);

  const txType = captureDirectionToTxType(direction);
  const matchedRule = merchant
    ? matchTransaction(enabledRules, { type: txType, amount: amountCents, note: merchant })
    : null;
  const matchedCategoryId = matchedRule?.categoryId ?? event.matchedCategoryId ?? null;

  const rowId = await upsertInboxRow({
    ...baseRow,
    amountCents,
    currency,
    direction,
    merchant,
    cardLast4,
    aiSuggested,
    matchedAccountId,
    matchedCategoryId,
    status: event.status === 'deferred' ? 'deferred' : 'pending',
  });

  if (
    event.status === 'quick_approved' &&
    direction !== 'refund' &&
    matchedAccountId &&
    matchedCategoryId &&
    activeAccountIds.has(matchedAccountId)
  ) {
    const txId = await commitCaptureInboxItem({
      id: rowId,
      stagedId: event.id,
      direction,
      amountCents,
      currency,
      occurredAt: event.occurredAt,
      merchant,
      channelLabel: event.channelLabel,
      matchedAccountId,
      matchedCategoryId,
    });
    recentTxs.push({
      id: txId,
      type: txType,
      amount: amountCents,
      currency,
      date: event.occurredAt,
      clientTag: `capture:${event.id}`,
      note: merchant ?? event.channelLabel,
    });
    summary.quickCommittedCount += 1;
    return;
  }

  summary.newPendingCount += 1;
}

type CaptureAccountType = typeof accounts.$inferSelect['type'];

/** Serialized drain entry point safe to invoke on launch, foreground resume, and screen focus. */
export function drainStagedEvents(): Promise<DrainSummary> {
  if (!activeDrain) {
    activeDrain = performDrain().finally(() => {
      activeDrain = null;
    });
  }
  return activeDrain;
}
