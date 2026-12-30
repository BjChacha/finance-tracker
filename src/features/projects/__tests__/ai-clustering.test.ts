jest.mock('../repository', () => ({
  listClusterableTransactions: jest.fn(),
}));

jest.mock('@/features/llm-usage/repository', () => ({
  recordLLMUsage: jest.fn(async () => {}),
}));

import { recordLLMUsage } from '@/features/llm-usage/repository';
import { ParseError } from '@/features/llm/chat';
import {
  buildRedactedClusterPayload,
  decodeProjectClusterResponse,
  discoverProjectClusters,
  isProjectClusterAiConfigured,
  redactNoteForClusterAi,
  refineProjectClusters,
} from '../ai-clustering';
import { clusterFingerprint, detectProjectClusters, type ClusterTransaction } from '../clustering';
import { listClusterableTransactions } from '../repository';

const TODAY = '2026-10-10';

function tx(overrides: Partial<ClusterTransaction> & { id: string; dateKey: string }): ClusterTransaction {
  return {
    type: 'expense',
    amount: 12_000,
    amountBaseCents: 48_000,
    currency: 'JPY',
    note: '',
    fee: 0,
    exchangeRate: 4_000,
    categoryName: '餐饮',
    parentCategoryName: null,
    ...overrides,
  };
}

const TRANSACTIONS: ClusterTransaction[] = [
  tx({
    id: 'tx-secret-1',
    dateKey: '2026-10-02',
    amount: 10_000,
    amountBaseCents: 48_000,
    currency: 'JPY',
    note: '大阪酒店 13800138000 订单1234567890123456',
    categoryName: '住宿',
    parentCategoryName: '旅行',
  }),
  tx({ id: 'tx-secret-2', dateKey: '2026-10-03', amount: 3_000, amountBaseCents: 14_400, note: '大阪拉面' }),
  tx({ id: 'tx-secret-3', dateKey: '2026-10-04', amount: 2_000, amountBaseCents: 9_600, note: '大阪咖啡' }),
  tx({
    id: 'tx-cny-1',
    dateKey: '2026-10-05',
    amount: 8_000,
    amountBaseCents: 8_000,
    currency: 'CNY',
    note: '机场大巴',
    categoryName: '交通',
  }),
];

const CLUSTERS = detectProjectClusters(TRANSACTIONS, { today: TODAY, dismissedFingerprints: [] });

const AI_CONTENT = JSON.stringify({
  clusters: [
    {
      name: '大阪行程',
      icon: 'plane',
      color: '#3B82F6',
      startDayOffset: 0,
      endDayOffset: 2,
      includedIndices: [0, 2],
      confidence: 0.92,
      summary: '大阪吃住行',
    },
  ],
});

function aiResponse(content: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 200, completion_tokens: 80 },
    }),
  } as unknown as Response;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('redaction', () => {
  it('脱敏备注：移除手机号与长卡号/订单号，保留短词与常见金额', () => {
    expect(redactNoteForClusterAi('大阪酒店 13800138000 订单1234567890123456 消费3200')).toBe('大阪酒店 订单 消费3200');
    expect(redactNoteForClusterAi('  ')).toBe('');
    expect(redactNoteForClusterAi('x'.repeat(300))).toHaveLength(120);
  });

  it('出站摘要只含 6 个字段，绝不含 txId / dateKey / 账户名（隐含）', () => {
    expect(CLUSTERS).toHaveLength(1);
    const cluster = CLUSTERS[0]!;
    const payload = buildRedactedClusterPayload(cluster);

    expect(payload.length).toBeGreaterThanOrEqual(3);
    for (const item of payload) {
      expect(Object.keys(item).sort()).toEqual([
        'amountYuan',
        'category',
        'currency',
        'dayOffset',
        'i',
        'note',
      ]);
    }
    expect(payload[0]).toEqual({
      i: 0,
      dayOffset: 1,
      amountYuan: 480,
      currency: 'JPY',
      category: '旅行›住宿',
      note: '大阪酒店 订单',
    });
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('tx-secret');
    expect(serialized).not.toContain('2026-10-02');
    expect(serialized).not.toContain('13800138000');
    expect(serialized).not.toContain('1234567890123456');
  });
});

describe('decodeProjectClusterResponse', () => {
  it('校验并归一化图标/颜色/索引，非法响应抛 invalid_response', () => {
    const decoded = decodeProjectClusterResponse(AI_CONTENT);
    expect(decoded.clusters).toEqual([
      {
        name: '大阪行程',
        icon: 'plane',
        color: '#3B82F6',
        startDayOffset: 0,
        endDayOffset: 2,
        includedIndices: [0, 2],
        confidence: 0.92,
        summary: '大阪吃住行',
      },
    ]);

    const normalized = decodeProjectClusterResponse(
      JSON.stringify({
        clusters: [
          {
            name: '  测试  ',
            icon: 'not-an-icon',
            color: 'red',
            includedIndices: [3, 3, 1],
            confidence: 0.9,
          },
        ],
      }),
    );
    expect(normalized.clusters[0]).toMatchObject({
      name: '测试',
      icon: 'briefcase',
      color: expect.stringMatching(/^#[0-9A-F]{6}$/),
      includedIndices: [3, 1],
      confidence: 0.9,
    });

    for (const content of ['oops', '{"clusters":{}}', JSON.stringify({ clusters: [{ name: '', includedIndices: [0] }] })]) {
      expect(() => decodeProjectClusterResponse(content)).toThrow(ParseError);
    }
  });
});

describe('refineProjectClusters', () => {
  it('缺 key 时直接返回确定性命名，不算失败也不调用模型', async () => {
    const result = await refineProjectClusters(CLUSTERS, {
      settings: { apiKey: '', baseUrl: 'https://llm.invalid', model: 'deepseek-flash', timeoutMs: 1000 },
    });
    expect(result.aiUsed).toBe(false);
    expect(result.failed).toBe(false);
    expect(result.suggestions).toHaveLength(1);
    expect(result.suggestions[0]!.source).toBe('deterministic');
    expect(result.suggestions[0]!.name).toBe('外币行程 (JPY)');
    expect(result.suggestions[0]!.transactionIds).toEqual(CLUSTERS[0]!.transactionIds);
    expect(isProjectClusterAiConfigured({ apiKey: 'x', baseUrl: '', model: '', timeoutMs: 0 })).toBe(true);
  });

  it('AI 语义命名/过滤：按 includedIndices 还原交易并覆盖命名', async () => {
    const transport = jest.fn(async (_body: unknown) => ({
      choices: [{ message: { content: AI_CONTENT } }],
    }));
    const result = await refineProjectClusters(CLUSTERS, {
      settings: { apiKey: 'test-key', baseUrl: 'https://llm.invalid', model: 'deepseek-flash', timeoutMs: 5000 },
      transport,
    });
    expect(result.aiUsed).toBe(true);
    expect(result.failed).toBe(false);
    expect(transport).toHaveBeenCalledTimes(1);
    const request = transport.mock.calls[0]![0] as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(request.messages[0]!.role).toBe('system');
    const payload = JSON.parse(request.messages[1]!.content) as { items: Array<Record<string, unknown>> };
    for (const item of payload.items) {
      expect(Object.keys(item).sort()).toEqual(['amountYuan', 'category', 'currency', 'dayOffset', 'i', 'note']);
    }
    expect(request.messages[1]!.content).not.toContain('tx-secret');
    expect(request.messages[1]!.content).not.toContain('2026-10');
    expect(request.messages[1]!.content).not.toContain('13800138000');

    expect(result.suggestions).toHaveLength(1);
    const suggestion = result.suggestions[0]!;
    expect(suggestion.source).toBe('ai');
    expect(suggestion.name).toBe('大阪行程');
    expect(suggestion.icon).toBe('plane');
    expect(suggestion.color).toBe('#3B82F6');
    expect(suggestion.transactionIds).toEqual(['tx-secret-1', 'tx-secret-3']);
    expect(suggestion.txCount).toBe(2);
    expect(suggestion.expenseBaseCents).toBe(48_000 + 9_600);
    expect(suggestion.confidence).toBe(0.92);
    expect(suggestion.fingerprint).toBe(clusterFingerprint(['tx-secret-1', 'tx-secret-3']));
  });

  it('真实 HTTP 调用以 project_cluster 记录用量', async () => {
    const http = (async () => aiResponse(AI_CONTENT)) as unknown as typeof fetch;
    const result = await refineProjectClusters(CLUSTERS, {
      settings: { apiKey: 'test-key', baseUrl: 'https://llm.invalid', model: 'deepseek-flash', timeoutMs: 5000 },
      http,
    });
    expect(result.aiUsed).toBe(true);
    expect(recordLLMUsage).toHaveBeenCalledWith(
      'project_cluster',
      'deepseek-flash',
      { promptTokens: 200, cacheHitTokens: 0, cacheMissTokens: 200, completionTokens: 80 },
      expect.any(Date),
    );
  });

  it('网络/解析失败时静默回退确定性候选，绝不抛错', async () => {
    const offline = jest.fn(async () => {
      throw new Error('offline');
    });
    const failed = await refineProjectClusters(CLUSTERS, {
      settings: { apiKey: 'test-key', baseUrl: 'https://llm.invalid', model: 'deepseek-flash', timeoutMs: 5000 },
      transport: offline,
    });
    expect(failed.aiUsed).toBe(false);
    expect(failed.failed).toBe(true);
    expect(failed.failure).toBe('network');
    expect(failed.suggestions).toHaveLength(1);
    expect(failed.suggestions[0]!.source).toBe('deterministic');

    const invalid = jest.fn(async () => ({ choices: [{ message: { content: '{}' } }] }));
    const failedParse = await refineProjectClusters(CLUSTERS, {
      settings: { apiKey: 'test-key', baseUrl: 'https://llm.invalid', model: 'deepseek-flash', timeoutMs: 5000 },
      transport: invalid,
    });
    expect(failedParse.failed).toBe(true);
    expect(failedParse.failure).toBe('invalid_response');
    expect(failedParse.suggestions[0]!.source).toBe('deterministic');
  });

  it('AI 判定全是噪音（clusters: []）时不展示该候选', async () => {
    const transport = jest.fn(async () => ({ choices: [{ message: { content: '{"clusters":[]}' } }] }));
    const result = await refineProjectClusters(CLUSTERS, {
      settings: { apiKey: 'test-key', baseUrl: 'https://llm.invalid', model: 'deepseek-flash', timeoutMs: 5000 },
      transport,
    });
    expect(result.aiUsed).toBe(true);
    expect(result.suggestions).toEqual([]);
  });
});

describe('discoverProjectClusters', () => {
  it('读取交易 + 已忽略指纹；忽略后的聚类不再出现', async () => {
    jest.mocked(listClusterableTransactions).mockResolvedValue(TRANSACTIONS);
    const first = await discoverProjectClusters({
      today: TODAY,
      dismissed: [],
      refine: { settings: { apiKey: '', baseUrl: '', model: 'deepseek-flash', timeoutMs: 1000 } },
    });
    expect(first.suggestions).toHaveLength(1);

    const fingerprint = first.suggestions[0]!.fingerprint;
    const dismissed = await discoverProjectClusters({
      today: TODAY,
      dismissed: [fingerprint],
      refine: { settings: { apiKey: '', baseUrl: '', model: 'deepseek-flash', timeoutMs: 1000 } },
    });
    expect(dismissed.suggestions).toEqual([]);
    expect(listClusterableTransactions).toHaveBeenCalledWith({ today: TODAY });
  });
});
