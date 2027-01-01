import type { TransactionType } from '@/db/schema';

export type AddTransactionRouteParams = {
  amount?: string;
  currency?: string;
  type?: string;
  handoffId?: string;
};

export type AddTransactionLaunch = {
  initialAmountCents: number | null;
  initialCurrency: string;
  initialType: TransactionType;
  /** 路由显式指定了 type（expense/income/transfer）：该类型视为用户已选，不再自动预测 */
  initialTypeExplicit: boolean;
};

export function parseAddTransactionLaunch(params: AddTransactionRouteParams): AddTransactionLaunch {
  const amount = params.amount != null && params.amount !== '' ? Number(params.amount) : null;
  const explicitType =
    params.type === 'expense' || params.type === 'income' || params.type === 'transfer'
      ? params.type
      : null;
  return {
    initialAmountCents:
      amount !== null && Number.isSafeInteger(amount) && amount > 0 ? amount : null,
    initialCurrency: params.currency?.trim().toUpperCase() || 'CNY',
    initialType: explicitType ?? 'expense',
    initialTypeExplicit: explicitType !== null,
  };
}
