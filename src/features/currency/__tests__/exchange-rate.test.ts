import { RATE_SCALE } from '@/lib/money';
import { resolveExchangeRate } from '../exchange-rate';

describe('resolveExchangeRate', () => {
  it('CNY 返回 RATE_SCALE', () => {
    expect(resolveExchangeRate('CNY', { PEN: 1.93 })).toBe(RATE_SCALE);
  });

  it('PEN + {PEN:1.93} 返回 1_930_000', () => {
    expect(resolveExchangeRate('PEN', { PEN: 1.93 })).toBe(1_930_000);
  });

  it('USD + {} 缺失汇率回退 RATE_SCALE', () => {
    expect(resolveExchangeRate('USD', {})).toBe(RATE_SCALE);
  });

  it('小写 pen 也命中缓存', () => {
    expect(resolveExchangeRate('pen', { PEN: 1.93 })).toBe(1_930_000);
  });

  it('rates 为空时外币回退 RATE_SCALE', () => {
    expect(resolveExchangeRate('USD', null)).toBe(RATE_SCALE);
    expect(resolveExchangeRate('USD', undefined)).toBe(RATE_SCALE);
  });
});
