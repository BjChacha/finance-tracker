import type { CategorySource, TransactionType } from '@/db/schema';

/**
 * 表单草稿的文本级快照：保留用户输入原文（金额/手续费表达式、日期时间文本等），
 * 不预先解析，供审批页条目与 TransactionForm 草稿模式共享。
 */
export type TransactionFormDraft = {
  type: TransactionType;
  amountText: string;
  feeText: string;
  accountId: string | null;
  toAccountId: string | null;
  categoryId: string | null;
  projectId: string | null;
  /** YYYY-MM-DD */
  dateText: string;
  /** HH:mm */
  timeText: string;
  dateSelected: boolean;
  note: string;
  tags: string[];
  currency: string;
  categorySource: CategorySource | null;
};
