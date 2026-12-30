import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { todayKey } from '@/lib/date';
import {
  DEFAULT_CALIBRATION,
  recommendTransaction,
  type SuggestTransactionType,
  type TransactionSuggestion,
} from './model';
import {
  dismissRuleCandidate,
  listRuleCandidates,
  readCalibration,
  readCachedBaseline,
  type RuleCandidateListItem,
} from './repository';

export type UseTransactionSuggestionOptions = {
  type: SuggestTransactionType | null;
  fixed?: { categoryId?: string | null; accountId?: string | null; toAccountId?: string | null };
  amountBaseCents: number | null;
  currency: string;
  allowedCategoryIds?: ReadonlySet<string>;
  allowedAccountIds?: ReadonlySet<string>;
  /** 备注文本（表单传入 trimmed note）；命中已知商户 token 时即时加分 */
  note?: string;
  enabled: boolean;
};

/**
 * 联合预测交易类型/分类/账户/转账对。
 * 只读 settings 里缓存的基线 + 校准参数（staleTime: Infinity），
 * 打开表单绝不触发 SQLite 全历史扫描；空闲时由 SuggestionCalibrationRunner 重建并预热缓存。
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
  const note = opts.note?.trim() || undefined;

  const { data: baseline } = useQuery({
    queryKey: ['suggest-baseline'],
    queryFn: readCachedBaseline,
    staleTime: Infinity,
    enabled,
  });
  const calibrationQuery = useQuery({
    queryKey: ['suggest-calibration'],
    queryFn: readCalibration,
    staleTime: Infinity,
    enabled,
  });
  // 校准读取失败时退回默认阈值，不能因为校准缺失让推荐整体失效
  const calibration = calibrationQuery.data ?? (calibrationQuery.isError ? DEFAULT_CALIBRATION : undefined);

  return useMemo(() => {
    if (
      !enabled ||
      !baseline ||
      !calibration ||
      amountBaseCents == null ||
      amountBaseCents <= 0
    ) {
      return null;
    }
    const now = new Date();
    return recommendTransaction(baseline, {
      type,
      amountBaseCents,
      currency,
      today: todayKey(),
      hour: now.getHours(),
      weekday: now.getDay(),
      note,
      calibration,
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
    calibration,
    type,
    amountBaseCents,
    currency,
    note,
    allowedCategoryIds,
    allowedAccountIds,
    fixedCategoryId,
    fixedAccountId,
    fixedToAccountId,
  ]);
}

/** key: ['rule-candidates']；由空闲飞轮刷新并预热 */
export function useRuleCandidates() {
  return useQuery<RuleCandidateListItem[]>({
    queryKey: ['rule-candidates'],
    queryFn: listRuleCandidates,
    staleTime: 30_000,
  });
}

export function useDismissRuleCandidate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (keyword: string) => dismissRuleCandidate(keyword),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rule-candidates'] }),
  });
}
