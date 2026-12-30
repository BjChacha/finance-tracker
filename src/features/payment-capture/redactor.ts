const OTP_KEYWORDS = /验证码|校验码|动态码|动态密码|安全码|登录确认/;

const BALANCE_LIMIT_CLAUSE =
  /(?:当前|目前|卡内|活期|账户|信用)?(?:可用|剩余|账单|本期)?(?:余额|额度|余款)(?:为|是|约)?[：:\s]*(?:人民币|CNY|RMB|USD|HKD|JPY|EUR|美元|港币|港元|日元|欧元|HK\$|US\$|[¥￥$€£])?\s*[0-9,]+(?:\.[0-9]+)?\s*(?:元|美元|港币|港元|日元|円|欧元)?/gi;

// Preserve 尾号1234, but redact 10–19 digit card/account numbers.
const LONG_CARD_NUMBER = /(?<!\d)\d{10,19}(?!\d)/g;

// Redact mainland 11-digit mobile numbers (even if not caught as card numbers, handled explicitly).
const PHONE_NUMBER = /(?<!\d)1[3-9]\d{9}(?!\d)/g;

export type RedactionResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'otp_detected' | 'empty' };

/**
 * Strictly redacts sensitive financial text before any opt-in Stage-3 remote inference.
 * - Immediately aborts if any OTP / verification keyword appears.
 * - Strips balances and credit limits.
 * - Redacts 11-digit phone numbers and 10-19 digit card/account numbers while preserving `尾号\d{4}`.
 */
export function redactPaymentText(input: string): RedactionResult {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, reason: 'empty' };
  if (OTP_KEYWORDS.test(trimmed)) {
    return { ok: false, reason: 'otp_detected' };
  }

  // Temporarily shield explicit "尾号1234" tokens (already only 4 digits, double-safe).
  const sanitized = trimmed
    .replace(BALANCE_LIMIT_CLAUSE, '')
    .replace(PHONE_NUMBER, '[手机号已脱敏]')
    .replace(LONG_CARD_NUMBER, (match) => `[卡号*${match.slice(-4)}]`)
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!sanitized) return { ok: false, reason: 'empty' };
  return { ok: true, text: sanitized };
}
