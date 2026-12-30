import type { QueryClient } from '@tanstack/react-query';
import { markSuggestionsDirty } from '@/features/suggestions/dirty';

/**
 * 交易数据变更后的集中失效：明细、单笔详情、账户余额，
 * 统计（stats）与预算（budget/budgets）前缀，以及分类推荐基线。
 * 资产候选由最近支出推导，也必须随交易变化刷新。
 */
export async function invalidateTransactionData(qc: QueryClient): Promise<void> {
  // 建议基线不再立刻失效（否则下次打开表单会在热路径触发全量历史扫描）：
  // 只标脏，由 SuggestionCalibrationRunner 空闲防抖重建并预热缓存，旧基线继续可用。
  markSuggestionsDirty();
  await Promise.all([
    qc.invalidateQueries({ queryKey: ['transactions'] }),
    qc.invalidateQueries({ queryKey: ['transaction'] }),
    qc.invalidateQueries({ queryKey: ['transactions-summary'] }),
    qc.invalidateQueries({ queryKey: ['account-balances'] }),
    qc.invalidateQueries({ queryKey: ['stats'] }),
    qc.invalidateQueries({ queryKey: ['budget'] }),
    qc.invalidateQueries({ queryKey: ['budgets'] }),
    qc.invalidateQueries({ queryKey: ['budget-status'] }),
    qc.invalidateQueries({ queryKey: ['reports'] }),
    qc.invalidateQueries({ queryKey: ['personal-assets', 'candidates'] }),
  ]);
}
