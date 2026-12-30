import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { todayKey } from '@/lib/date';
import {
  recommendTransaction,
  type SuggestTransactionType,
  type TransactionSuggestion,
} from './model';
import { ensureBaseline } from './repository';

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
