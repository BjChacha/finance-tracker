import type { QueryClient } from '@tanstack/react-query';
import { markSuggestionsDirty } from '@/features/suggestions/dirty';

/**
 * 交易数据变更后需要失效的查询前缀：明细、单笔详情、账户余额，
 * 统计（stats）与预算（budget/budgets）前缀，以及分类推荐基线。
 * 资产候选由最近支出推导，也必须随交易变化刷新。
 */
const INVALIDATED_QUERY_KEYS = [
  ['transactions'],
  ['transaction'],
  ['transactions-summary'],
  ['account-balances'],
  ['stats'],
  ['budget'],
  ['budgets'],
  ['budget-status'],
  ['reports'],
  ['personal-assets', 'candidates'],
] as const;

/**
 * 交易数据变更后的集中失效。
 *
 * 失效本身同步发起（标记 stale 并启动活跃查询的后台重取），但**不等待重取完成**：
 * 旧实现把十几个独立 SQL 重取串进保存流程，`await mutateAsync()` 要等整个看板+流水+
 * 个人页所有常驻查询重新跑完才弹 toast/收起表单，一次记账会出现数百毫秒的「保存卡住」。
 * 现在保存/删除在写入成功后立刻返回，缓存更新随重取完成各自刷新 UI。
 *
 * 建议基线不再立刻失效（否则下次打开表单会在热路径触发全量历史扫描）：
 * 只标脏，由 SuggestionCalibrationRunner 空闲防抖重建并预热缓存，旧基线继续可用。
 */
export function invalidateTransactionData(qc: QueryClient): Promise<void> {
  markSuggestionsDirty();
  for (const queryKey of INVALIDATED_QUERY_KEYS) {
    // 不 await：让 mutation onSuccess 立即完成。invalidateQueries 内部会跑活跃查询的
    // refetch；查询失败会记录到对应 query 状态而不是让这里 reject。
    void Promise.resolve(qc.invalidateQueries({ queryKey })).catch(() => undefined);
  }
  return Promise.resolve();
}
