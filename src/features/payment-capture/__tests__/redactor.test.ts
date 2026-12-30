import { redactPaymentText } from '../redactor';

describe('redactPaymentText', () => {
  it('aborts immediately when any OTP / verification keyword appears', () => {
    expect(redactPaymentText('【招商银行】验证码123456，支付35.00元')).toEqual({
      ok: false,
      reason: 'otp_detected',
    });
    expect(redactPaymentText('动态密码998811，请勿泄露')).toEqual({
      ok: false,
      reason: 'otp_detected',
    });
    expect(redactPaymentText('登录确认：若非本人操作请联系客服')).toEqual({
      ok: false,
      reason: 'otp_detected',
    });
  });

  it('strips balances/limits, redacts full card numbers and phone numbers, preserves 尾号1234', () => {
    const res = redactPaymentText(
      '【招商银行】您尾号8848卡号6225880123456789消费人民币35.00元，联系电话13800138000，可用额度19,965.00元。',
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.text).toContain('尾号8848');
    expect(res.text).toContain('35.00元');
    expect(res.text).not.toContain('6225880123456789');
    expect(res.text).not.toContain('13800138000');
    expect(res.text).not.toContain('19,965.00');
    expect(res.text).toContain('[手机号已脱敏]');
    expect(res.text).toContain('[卡号*6789]');
  });

  it('returns empty error for blank strings', () => {
    expect(redactPaymentText('   ')).toEqual({ ok: false, reason: 'empty' });
  });
});
