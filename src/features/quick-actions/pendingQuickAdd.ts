import type { PendingQuickAddLaunch } from '@/lib/quickKeypad';

export const QUICK_ADD_TRANSACTION_PATH = '/quick-add-transaction';
export const NATURAL_LANGUAGE_PATH = '/natural-language-transaction';

export type NaturalLanguageHref = {
  pathname: typeof NATURAL_LANGUAGE_PATH;
  params: { source: 'launcher' };
};

/** Launcher-originated entry: translucent scrim over the desktop, exit closes the app. */
export function toNaturalLanguageHref(): NaturalLanguageHref {
  return { pathname: NATURAL_LANGUAGE_PATH, params: { source: 'launcher' } };
}

export type QuickAddTransactionHref = {
  pathname: typeof QUICK_ADD_TRANSACTION_PATH;
  params: {
    amount: string;
    currency: string;
    /** 仅负数（收入）显式传入；正数默认支出不锁定类型，保留预测能力 */
    type?: "income";
    handoffId: string;
  };
};

export function toQuickAddTransactionHref(
  launch: PendingQuickAddLaunch,
): QuickAddTransactionHref {
  return {
    pathname: QUICK_ADD_TRANSACTION_PATH,
    params: {
      amount: String(launch.amountCents),
      currency: launch.currency,
      ...(launch.type === "income" ? { type: "income" as const } : {}),
      handoffId: launch.handoffId,
    },
  };
}
