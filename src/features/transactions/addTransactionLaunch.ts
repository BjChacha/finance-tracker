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
  initialType: Extract<TransactionType, 'expense' | 'income'>;
  /** 路由显式指定了 type（explicit/income）：该类型视为用户已选，不再自动预测 */
  initialTypeExplicit: boolean;
};

export function parseAddTransactionLaunch(params: AddTransactionRouteParams): AddTransactionLaunch {
  const amount = params.amount != null && params.amount !== '' ? Number(params.amount) : null;
  const typeExplicit = params.type === 'expense' || params.type === 'income';
  return {
    initialAmountCents:
      amount !== null && Number.isSafeInteger(amount) && amount > 0 ? amount : null,
    initialCurrency: params.currency?.trim().toUpperCase() || 'CNY',
    initialType: params.type === 'income' ? 'income' : 'expense',
    initialTypeExplicit: typeExplicit,
  };
}
