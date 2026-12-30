import type { CaptureDirection, TransactionType } from '@/db/schema';
import { captureDirectionToTxType } from './types';

export const TIER_B_DEDUP_WINDOW_MS = 120_000;

export type DedupCandidateEvent = {
  stagedId: string;
  occurredAt: number;
  amountCents: number;
  currency: string;
  direction: CaptureDirection;
  channelGroup: string;
  sourcePackage: string;
  cardLast4?: string | null;
  walletHint?: string | null;
};

export type ExistingTransactionSnapshot = {
  id: string;
  type: TransactionType;
  amount: number;
  currency: string;
  date: number;
  clientTag: string | null;
  note: string;
};

/**
 * Tier-B late-arrival dedup when draining staged rows against recently written `transactions`.
 *
 * Returns the matched existing transaction ID when:
 * 1. Exact idempotent `clientTag === 'capture:<stagedId>'`, OR
 * 2. Exact `(type, amount, currency)` within ±120s AND either the existing tx is from capture
 *    (`clientTag LIKE 'capture:%'`) or represents a complementary manual/other-channel entry.
 *    WeChat self-fund (`微信零钱` / `零钱通`) never auto-merges into another unrelated expense.
 */
export function findDuplicateTransaction(
  event: DedupCandidateEvent,
  recentTransactions: readonly ExistingTransactionSnapshot[],
  windowMs = TIER_B_DEDUP_WINDOW_MS,
): { transactionId: string; reason: 'exact_client_tag' | 'window_match' } | null {
  const expectedClientTag = `capture:${event.stagedId}`;
  const exactTagHit = recentTransactions.find((tx) => tx.clientTag === expectedClientTag);
  if (exactTagHit) {
    return { transactionId: exactTagHit.id, reason: 'exact_client_tag' };
  }

  // WeChat self-fund payments don't generate a complementary bank SMS.
  const isWeChatSelfFund =
    event.sourcePackage === 'com.tencent.mm' &&
    (event.walletHint === '微信零钱' || event.walletHint === '零钱通');

  const expectedType = captureDirectionToTxType(event.direction);
  for (const tx of recentTransactions) {
    if (Math.abs(tx.date - event.occurredAt) > windowMs) continue;
    if (tx.type !== expectedType) continue;
    if (tx.amount !== event.amountCents) continue;
    if (tx.currency.toUpperCase() !== event.currency.toUpperCase()) continue;

    if (isWeChatSelfFund && !tx.clientTag?.startsWith('capture:')) continue;
    if (tx.clientTag?.startsWith('capture:')) {
      return { transactionId: tx.id, reason: 'window_match' };
    }
    // Same-window exact match against a recently saved non-capture transaction.
    return { transactionId: tx.id, reason: 'window_match' };
  }

  return null;
}
