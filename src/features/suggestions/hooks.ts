import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { todayKey } from '@/lib/date';
import {
  recommendTransaction,
  scoreAccounts,
  scoreCategories,
  scoreTransferPairs,
  type CategorySuggestType,
  type SuggestTransactionType,
  type TransactionSuggestion,
  type TransferPairScore,
} from './model';
import { ensureBaseline } from './repository';

const EMPTY_SCORES = new Map<string, number>();
const EMPTY_PAIR_SCORES: readonly TransferPairScore[] = [];

/**
 * 按金额对分类打分。key: ['suggest-baseline'](交易变更后由 invalidateTransactionData 失效)。
 * 返回「分类 id → 得分」,按得分降序迭代;未启用/无金额/无基线时返回空 Map。
 */
export function useCategorySuggestion(opts: {
  type: CategorySuggestType;
  amountCents: number | null;
  enabled: boolean;
}): Map<string, number> {
  const { type, amountCents, enabled } = opts;
  const { data: baseline } = useQuery({
    queryKey: ['suggest-baseline'],
    queryFn: ensureBaseline,
    staleTime: Infinity,
    enabled,
  });

  return useMemo(() => {
    if (!enabled || !baseline || amountCents === null || amountCents <= 0) return EMPTY_SCORES;
    return scoreCategories(baseline, type, amountCents, todayKey());
  }, [enabled, baseline, type, amountCents]);
}

export type AccountSuggestion = {
  accountScores: ReadonlyMap<string, number>;
  transferPairs: readonly TransferPairScore[];
};

const EMPTY_ACCOUNT_SUGGESTION: AccountSuggestion = {
  accountScores: EMPTY_SCORES,
  transferPairs: EMPTY_PAIR_SCORES,
};

export function useAccountSuggestion(opts: {
  type: SuggestTransactionType;
  amountCents: number | null;
  enabled: boolean;
}): AccountSuggestion {
  const { type, amountCents, enabled } = opts;
  const { data: baseline } = useQuery({
    queryKey: ['suggest-baseline'],
    queryFn: ensureBaseline,
    staleTime: Infinity,
    enabled,
  });

  return useMemo(() => {
    if (!enabled || !baseline || amountCents === null || amountCents <= 0) {
      return EMPTY_ACCOUNT_SUGGESTION;
    }

    const today = todayKey();
    if (type === 'transfer') {
      return {
        accountScores: EMPTY_SCORES,
        transferPairs: scoreTransferPairs(baseline, amountCents, today),
      };
    }

    return {
      accountScores: scoreAccounts(baseline, type, amountCents, today),
      transferPairs: EMPTY_PAIR_SCORES,
    };
  }, [enabled, baseline, type, amountCents]);
}

export type UseTransactionSuggestionOptions = {
  type: SuggestTransactionType | null;
  fixed?: { categoryId?: string | null; accountId?: string | null; toAccountId?: string | null };
  amountBaseCents: number | null;
  currency: string;
  allowedCategoryIds?: ReadonlySet<string>;
  allowedAccountIds?: ReadonlySet<string>;
  enabled: boolean;
};

/**
 * 联合预测交易类型/分类/账户/转账对。
 * queryKey 与旧 hooks 共用 ['suggest-baseline']（交易变更后由 invalidateTransactionData 失效）；
 * enabled=false / 无基线 / 无有效金额时返回 null。
 * fixed 内 null 表示显式固定为空，undefined 表示未固定（可预测），原样透传。
 */
export function useTransactionSuggestion(
  opts: UseTransactionSuggestionOptions,
): TransactionSuggestion | null {
  const {
    type,
    amountBaseCents,
    currency,
    allowedCategoryIds,
    allowedAccountIds,
    enabled,
  } = opts;
  // 拆成原始字段作为 useMemo 依赖，避免 fixed 对象身份变化导致重复计算
  const fixedCategoryId = opts.fixed?.categoryId;
  const fixedAccountId = opts.fixed?.accountId;
  const fixedToAccountId = opts.fixed?.toAccountId;

  const { data: baseline } = useQuery({
    queryKey: ['suggest-baseline'],
    queryFn: ensureBaseline,
    staleTime: Infinity,
    enabled,
  });

  return useMemo(() => {
    if (!enabled || !baseline || amountBaseCents == null || amountBaseCents <= 0) return null;
    const now = new Date();
    return recommendTransaction(baseline, {
      type,
      amountBaseCents,
      currency,
      today: todayKey(),
      hour: now.getHours(),
      weekday: now.getDay(),
      fixed: {
        categoryId: fixedCategoryId,
        accountId: fixedAccountId,
        toAccountId: fixedToAccountId,
      },
      allowed: {
        categoryIds: allowedCategoryIds,
        accountIds: allowedAccountIds,
      },
    });
  }, [
    enabled,
    baseline,
    type,
    amountBaseCents,
    currency,
    allowedCategoryIds,
    allowedAccountIds,
    fixedCategoryId,
    fixedAccountId,
    fixedToAccountId,
  ]);
}
