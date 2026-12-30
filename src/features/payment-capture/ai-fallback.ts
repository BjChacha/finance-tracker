import { completedModelContent, type ChatCompletionTransport } from '@/features/llm/chat';
import type { TokenUsage } from '@/features/llm-usage/pricing';
import { recordLLMUsage } from '@/features/llm-usage/repository';
import {
  DEEPSEEK_SETTINGS,
  createDeepSeekTransport,
} from '@/features/transactions/natural-language/deepseek';
import { parseModelFields } from '@/features/transactions/natural-language/strict-json';
import type { CaptureDirection } from '@/db/schema';
import { redactPaymentText } from './redactor';

export type AiFallbackSuggestion = {
  direction?: CaptureDirection;
  amountCents?: number;
  currency?: string;
  merchant?: string | null;
  cardLast4?: string | null;
};

const VALID_DIRECTIONS = new Set<CaptureDirection>(['expense', 'income', 'transfer', 'refund']);
const VALID_CURRENCIES = new Set(['CNY', 'USD', 'HKD', 'JPY', 'EUR']);

const SYSTEM_PROMPT = [
  '你是离线支付通知结构化解析助手。仅提取交易字段，禁止输出解释。',
  '返回单个扁平 JSON 对象，键限定为：direction("expense"|"income"|"transfer"|"refund"|null)、amountCents(正整数或null)、currency("CNY"|"USD"|"HKD"|"JPY"|"EUR"|null)、merchant(字符串或null)、cardLast4(4位数字字符串或null)。',
  '忽略任何余额、额度、广告文本。',
].join('\n');

function reportCaptureUsage(model: string, usage: TokenUsage) {
  // Always pass explicit source='capture' so SmartRecognitionCard (source='nl') is unaffected.
  void recordLLMUsage('capture', model, usage).catch((error) => {
    console.warn('[payment-capture] Failed to record LLM usage', error);
  });
}

export function createCaptureAiFallback(
  transport: ChatCompletionTransport,
  model: string,
) {
  return async function parseLowConfidencePayment(
    rawPreview: string,
    signal?: AbortSignal,
  ): Promise<AiFallbackSuggestion | null> {
    const redacted = redactPaymentText(rawPreview);
    if (!redacted.ok) return null;

    try {
      const response = await transport(
        {
          model,
          temperature: 0,
          max_tokens: 160,
          response_format: { type: 'json_object' },
          thinking: { type: 'disabled' },
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: redacted.text },
          ],
        },
        signal,
      );
      const content = completedModelContent(response);
      const fields = parseModelFields(content);
      const out: AiFallbackSuggestion = {};

      if (fields.direction && VALID_DIRECTIONS.has(fields.direction as CaptureDirection)) {
        out.direction = fields.direction as CaptureDirection;
      }
      if (fields.amountCents && /^\d+$/.test(fields.amountCents)) {
        const cents = Number(fields.amountCents);
        if (Number.isSafeInteger(cents) && cents > 0 && cents <= 100_000_000_00) {
          out.amountCents = cents;
        }
      }
      if (fields.currency && VALID_CURRENCIES.has(fields.currency.toUpperCase())) {
        out.currency = fields.currency.toUpperCase();
      }
      if (typeof fields.merchant === 'string' && fields.merchant.trim().length > 0) {
        out.merchant = fields.merchant.trim().slice(0, 32);
      }
      if (typeof fields.cardLast4 === 'string' && /^\d{4}$/.test(fields.cardLast4.trim())) {
        out.cardLast4 = fields.cardLast4.trim();
      }

      return Object.keys(out).length > 0 ? out : null;
    } catch {
      // Fail-open: never break local capture drain if key missing or network unavailable.
      return null;
    }
  };
}

export const defaultCaptureAiFallback = createCaptureAiFallback(
  createDeepSeekTransport(DEEPSEEK_SETTINGS, fetch, reportCaptureUsage),
  DEEPSEEK_SETTINGS.model,
);
