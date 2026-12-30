import type { ChatCompletionRequest } from '@/features/llm/chat';
import { createCaptureAiFallback } from '../ai-fallback';

jest.mock('@/features/llm-usage/repository', () => ({
  recordLLMUsage: jest.fn(async () => {}),
}));

describe('createCaptureAiFallback', () => {
  it('never invokes the transport when OTP text is present', async () => {
    const transport = jest.fn<Promise<unknown>, [ChatCompletionRequest, AbortSignal?]>();
    const parse = createCaptureAiFallback(transport, 'test-model');
    const result = await parse('【招商银行】验证码123456，支付35.00元');
    expect(result).toBeNull();
    expect(transport).not.toHaveBeenCalled();
  });

  it('sends redacted text and validates structured JSON response', async () => {
    const transport = jest.fn<Promise<unknown>, [ChatCompletionRequest, AbortSignal?]>(async () => ({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              direction: 'expense',
              amountCents: 3500,
              currency: 'CNY',
              merchant: '星巴克',
              cardLast4: '8848',
            }),
          },
        },
      ],
    }));
    const parse = createCaptureAiFallback(transport, 'test-model');
    const result = await parse(
      '您尾号8848卡号6225880123456789支出35.00元，手机13800138000，余额1200.00元',
    );
    expect(result).toEqual({
      direction: 'expense',
      amountCents: 3500,
      currency: 'CNY',
      merchant: '星巴克',
      cardLast4: '8848',
    });
    const body = transport.mock.calls[0]![0];
    const userPrompt = body.messages[1]!.content;
    expect(userPrompt).not.toContain('6225880123456789');
    expect(userPrompt).not.toContain('13800138000');
    expect(userPrompt).not.toContain('1200.00');
    expect(userPrompt).toContain('尾号8848');
  });

  it('fails open and returns null when transport throws or returns malformed JSON', async () => {
    const failing = createCaptureAiFallback(async () => {
      throw new Error('network error');
    }, 'test-model');
    expect(await failing('星巴克消费35.00元')).toBeNull();

    const malformed = createCaptureAiFallback(
      async () => ({ choices: [{ message: { content: 'not json' } }] }),
      'test-model',
    );
    expect(await malformed('星巴克消费35.00元')).toBeNull();
  });
});
