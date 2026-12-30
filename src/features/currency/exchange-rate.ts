import { parseRateToScaled, RATE_SCALE } from '@/lib/money';

/**
 * 解析币种到本位币（CNY）的定点汇率（×RATE_SCALE）。
 * CNY 恒为 RATE_SCALE；外币取汇率缓存，缺失/非法时 parseRateToScaled 回退 RATE_SCALE。
 * 与 TransactionForm 的 exchangeRateScaled 算法保持一致，避免两处漂移。
 */
export function resolveExchangeRate(
  currency: string,
  rates: Readonly<Record<string, number>> | null | undefined,
): number {
  const code = currency.toUpperCase();
  return code === 'CNY'
    ? RATE_SCALE
    : parseRateToScaled(String(rates?.[code] ?? ''));
}
