const mockRecordLLMUsage = jest.fn<Promise<void>, unknown[]>(() => Promise.resolve());
const mockGetSetting = jest.fn<Promise<unknown>, unknown[]>(() => Promise.resolve(null));
const mockSetSetting = jest.fn<Promise<void>, unknown[]>(() => Promise.resolve());

jest.mock('@/db/client', () => ({ db: {} }));
jest.mock('@/db/settings', () => ({
  getSetting: (...args: unknown[]) => mockGetSetting(...args),
  setSetting: (...args: unknown[]) => mockSetSetting(...args),
}));
jest.mock('@/features/llm-usage', () => ({
  recordLLMUsage: (...args: unknown[]) => mockRecordLLMUsage(...args),
}));

import { ParseError, type ChatCompletionRequest } from '@/features/llm/chat';
import type { TxListItem } from '@/features/transactions/repository';
import {
  AI_CANDIDATE_BATCH_SIZE,
  AI_CANDIDATE_COPY,
  AI_CANDIDATE_NAME_MAX_LEN,
  AI_CANDIDATE_REASON_MAX_LEN,
  buildAiAssetCandidatesRequest,
  buildRedactedCandidatePayload,
  createAiAssetCandidateClassifier,
  decodeAiAssetCandidatesResponse,
  listLeafAssetCategories,
  parseAiCandidateCache,
  pruneAiCandidateCache,
  redactNoteForAssetAi,
  runIncrementalAiEnrichment,
  selectCoarseAssetCandidates,
} from '../ai-candidates';
import {
  mergeAiAssetCandidates,
  pickAssetCandidates,
  transactionToAssetInput,
  type AiAssetCandidateCache,
} from '../candidates';
import { isAssetCategoryKey } from '../meta';
import { validateAssetInput } from '../repository';

let seq = 0;

function tx(partial: Partial<TxListItem> = {}): TxListItem {
  seq += 1;
  return {
    id: `tx-${seq}`,
    type: 'expense',
    amount: 20_000,
    fee: 0,
    accountId: 'acc-1',
    toAccountId: null,
    categoryId: 'cat-1',
    date: Date.parse('2026-11-01T12:00:00+08:00'),
    dateKey: '2026-11-01',
    note: '',
    tags: [],
    currency: 'CNY',
    exchangeRate: 1_000_000,
    amountBaseCents: 20_000,
    toAmount: null,
    categoryName: '购物',
    categoryIcon: 'shopping-bag',
    categoryColor: '#EC4899',
    parentCategoryName: '日常消费',
    projectId: 'proj-1',
    projectName: '秘密项目',
    projectIcon: 'target',
    projectColor: '#3B82F6',
    accountName: '招商银行信用卡',
    toAccountName: null,
    ...partial,
  };
}

function makeCompletionResponse(payload: unknown, withUsage = false) {
  return {
    choices: [
      {
        message: { content: JSON.stringify(payload) },
        finish_reason: 'stop',
      },
    ],
    ...(withUsage
      ? {
          usage: {
            prompt_tokens: 120,
            prompt_cache_hit_tokens: 20,
            prompt_cache_miss_tokens: 100,
            completion_tokens: 60,
          },
        }
      : {}),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('redactNoteForAssetAi / buildRedactedCandidatePayload', () => {
  it('移除手机号、固话、长卡号与订单号，保留品牌型号', () => {
    expect(redactNoteForAssetAi('iPhone 16 Pro 256G 手机 13812345678')).toBe('iPhone 16 Pro 256G 手机');
    expect(redactNoteForAssetAi('Sony A7C2 +86 139-8765-4321 顺丰SF123456789012')).toBe('Sony A7C2 顺丰SF');
    expect(redactNoteForAssetAi('RTX 4090 订单 202612301234567890')).toBe('RTX 4090 订单');
    expect(redactNoteForAssetAi('宜家沙发 卡号 6222 0210 0112 3456 789')).toBe('宜家沙发 卡号');
    expect(redactNoteForAssetAi('客服 010-87654321 戴森吸尘器')).toBe('客服 戴森吸尘器');
  });

  it('出站负载只含 i/amountYuan/category/parentCategory/note，绝不含敏感标识字段', () => {
    const item = tx({
      id: 'tx-secret-id',
      dateKey: '2026-11-12',
      accountName: '工商银行储蓄卡',
      projectName: '机密旅行',
      amountBaseCents: 129_900,
      categoryName: '数码',
      parentCategoryName: '购物',
      note: 'AirPods Pro 2 电话13800138000',
    });
    const payload = buildRedactedCandidatePayload([item]);
    expect(payload).toEqual([
      {
        i: 0,
        amountYuan: 1299,
        category: '数码',
        parentCategory: '购物',
        note: 'AirPods Pro 2 电话',
      },
    ]);
    expect(Object.keys(payload[0]!).sort()).toEqual([
      'amountYuan',
      'category',
      'i',
      'note',
      'parentCategory',
    ]);
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('tx-secret-id');
    expect(serialized).not.toContain('2026-11-12');
    expect(serialized).not.toContain('工商银行');
    expect(serialized).not.toContain('机密旅行');
    expect(serialized).not.toContain('13800138000');
  });
});

describe('selectCoarseAssetCandidates', () => {
  it('命中 score >= 15 或 ≥¥150 高召回规则（含品牌无关键词）', () => {
    const byScore = tx({ amountBaseCents: 10_000, categoryName: '数码', note: '' }); // 10+25=35
    const byHighRecall = tx({ amountBaseCents: 15_000, categoryName: '购物', note: '始祖鸟冲锋衣' }); // score=10, >=150元且非负向非周期非空备注
    const belowThreshold = tx({ amountBaseCents: 14_900, categoryName: '购物', note: '始祖鸟帽子' }); // score=10, <150元
    const negativeCat = tx({ amountBaseCents: 20_000, categoryName: '餐饮', note: '聚餐' }); // 负向
    const recurring = tx({ amountBaseCents: 20_000, categoryName: '购物', note: '固定购买', recurringRuleId: 'r1' }); // 周期
    const emptyNote = tx({ amountBaseCents: 20_000, categoryName: '购物', note: '   ' }); // 空备注，score=10
    const income = tx({ type: 'income', amountBaseCents: 500_000, note: '奖金' });

    const picked = selectCoarseAssetCandidates([
      byScore,
      byHighRecall,
      belowThreshold,
      negativeCat,
      recurring,
      emptyNote,
      income,
    ]);
    expect(picked.map((item) => item.id).sort()).toEqual([byHighRecall.id, byScore.id].sort());
  });

  it('增量缓存命中跳过，updatedAt 变更时重新入选', () => {
    const unchanged = tx({ id: 'tx-unchanged', amountBaseCents: 300_000, note: 'Switch' });
    const modified = tx({ id: 'tx-modified', amountBaseCents: 300_000, note: 'Sony A7C2' });
    const fresh = tx({ id: 'tx-fresh', amountBaseCents: 300_000, note: 'MacBook' });

    const aiCache: AiAssetCandidateCache = {
      'tx-unchanged': {
        txUpdatedAt: 1000,
        isAsset: true,
        confidence: 0.9,
        cleanName: 'Nintendo Switch',
        categoryKey: 'console',
        quantity: 1,
        reason: '游戏机',
        analyzedAt: 5000,
      },
      'tx-modified': {
        txUpdatedAt: 1000,
        isAsset: false,
        confidence: 0.85,
        cleanName: '',
        categoryKey: 'other',
        quantity: 1,
        reason: '旧判断',
        analyzedAt: 5000,
      },
    };
    const updatedAtMap = new Map<string, number>([
      ['tx-unchanged', 1000],
      ['tx-modified', 2000],
      ['tx-fresh', 3000],
    ]);

    const selected = selectCoarseAssetCandidates([unchanged, modified, fresh], {
      aiCache,
      txUpdatedAtMap: updatedAtMap,
    });
    expect(selected.map((item) => item.id).sort()).toEqual(['tx-fresh', 'tx-modified']);
  });
});

describe('parseAiCandidateCache / pruneAiCandidateCache', () => {
  it('丢弃损坏条目并按 analyzedAt 淘汰最旧记录', () => {
    const parsed = parseAiCandidateCache({
      good: {
        txUpdatedAt: 10,
        isAsset: true,
        confidence: 1.5, // clamped
        cleanName: '超长名称'.repeat(10), // clipped
        categoryKey: 'phone',
        quantity: 0, // clamped to 1
        reason: '超长理由理由理由理由理由理由', // clipped
        analyzedAt: 100,
      },
      bad: { isAsset: 'yes' },
      nullVal: null,
    });
    expect(Object.keys(parsed)).toEqual(['good']);
    expect(parsed.good!.confidence).toBe(1);
    expect(parsed.good!.cleanName.length).toBeLessThanOrEqual(AI_CANDIDATE_NAME_MAX_LEN);
    expect(parsed.good!.quantity).toBe(1);
    expect(parsed.good!.reason.length).toBeLessThanOrEqual(AI_CANDIDATE_REASON_MAX_LEN);

    const pruned = pruneAiCandidateCache(
      {
        a: { ...parsed.good!, analyzedAt: 1 },
        b: { ...parsed.good!, analyzedAt: 3 },
        c: { ...parsed.good!, analyzedAt: 2 },
      },
      2,
    );
    expect(Object.keys(pruned).sort()).toEqual(['b', 'c']);
  });
});

describe('buildAiAssetCandidatesRequest / decodeAiAssetCandidatesResponse', () => {
  it('请求含叶子分类白名单与 JSON/非思考开关', () => {
    const leaves = listLeafAssetCategories();
    expect(leaves.some((leaf) => leaf.key === 'phone')).toBe(true);
    expect(leaves.some((leaf) => leaf.key === 'shoes')).toBe(true);
    expect(leaves.some((leaf) => leaf.key === 'furniture')).toBe(true);

    const req = buildAiAssetCandidatesRequest(
      [{ i: 0, amountYuan: 5999, category: '数码', parentCategory: '购物', note: 'iPhone 16 Pro' }],
      'deepseek-flash',
    );
    expect(req.response_format).toEqual({ type: 'json_object' });
    expect(req.thinking).toEqual({ type: 'disabled' });
    expect(req.messages[0]?.content).toContain('phone(手机)');
    expect(req.messages[0]?.content).toContain('furniture(桌椅家具)');
    expect(req.messages[0]?.content).toContain('headphones(耳机)');
  });

  it('严格 Zod 解码、白名单校验回退、数量与文案长度夹紧', () => {
    const phoneTx = tx({ id: 'tx-phone', categoryName: '数码', note: '京东自营购买 iPhone 16 Pro 256G' });
    const badCatTx = tx({ id: 'tx-bad-cat', categoryName: '购物', note: '两双运动鞋子' });
    const unknownCatTx = tx({ id: 'tx-unknown-cat', categoryName: '购物', note: '神秘物件' });
    const json = JSON.stringify({
      items: [
        {
          i: 0,
          isAsset: true,
          confidence: 0.96,
          cleanName: 'iPhone 16 Pro 256G 钛金属原色超长后缀标题',
          categoryKey: 'phone',
          quantity: 1.2,
          reason: '耐用旗舰手机设备超过十二字限制',
        },
        {
          i: 1,
          isAsset: true,
          confidence: 0.88,
          cleanName: 'Hoka 跑鞋',
          categoryKey: 'not-a-real-leaf-key',
          quantity: 0,
          reason: '运动鞋靴',
        },
        {
          i: 2,
          isAsset: true,
          confidence: 0.75,
          cleanName: '神秘物件',
          categoryKey: 'invalid-key',
          quantity: 2.6,
          reason: '未知',
        },
        // Duplicate index should be ignored
        { i: 0, isAsset: false, confidence: 0.99, cleanName: '', categoryKey: '', quantity: 1, reason: '' },
        // Out of bounds index should be ignored
        { i: 99, isAsset: true, confidence: 0.9, cleanName: 'ghost', categoryKey: 'phone', quantity: 1, reason: '' },
      ],
    });

    const decoded = decodeAiAssetCandidatesResponse(json, [phoneTx, badCatTx, unknownCatTx], {
      txUpdatedAtMap: new Map([
        ['tx-phone', 123],
        ['tx-bad-cat', 456],
        ['tx-unknown-cat', 789],
      ]),
      analyzedAt: 9999,
    });
    expect(decoded).toHaveLength(3);
    expect(decoded[0]!.txId).toBe('tx-phone');
    expect(decoded[0]!.entry.categoryKey).toBe('phone');
    expect(isAssetCategoryKey(decoded[0]!.entry.categoryKey)).toBe(true);
    expect(decoded[0]!.entry.cleanName).toHaveLength(AI_CANDIDATE_NAME_MAX_LEN);
    expect(decoded[0]!.entry.reason).toHaveLength(AI_CANDIDATE_REASON_MAX_LEN);
    expect(decoded[0]!.entry.quantity).toBe(1);
    expect(decoded[0]!.entry.txUpdatedAt).toBe(123);

    expect(decoded[1]!.txId).toBe('tx-bad-cat');
    expect(decoded[1]!.entry.categoryKey).toBe('clothing'); // guessAssetCategory('两双运动鞋子') fallback
    expect(decoded[1]!.entry.quantity).toBe(1);

    expect(decoded[2]!.txId).toBe('tx-unknown-cat');
    expect(decoded[2]!.entry.categoryKey).toBe('other');
    expect(decoded[2]!.entry.quantity).toBe(3);
  });

  it('非法 JSON 或结构不符抛出 ParseError(invalid_response)', () => {
    const sample = [tx()];
    expect(() => decodeAiAssetCandidatesResponse('not-json', sample)).toThrow(ParseError);
    expect(() => decodeAiAssetCandidatesResponse(JSON.stringify({ wrong: [] }), sample)).toThrow(ParseError);
    expect(() =>
      decodeAiAssetCandidatesResponse(JSON.stringify({ items: [{ i: 0, isAsset: 'bad', confidence: 0.5 }] }), sample),
    ).toThrow(ParseError);
  });
});

describe('runIncrementalAiEnrichment', () => {
  it('缺 key 时静默降级为 missing_key 不抛错', async () => {
    const result = await runIncrementalAiEnrichment({
      candidates: [tx()],
      initialCache: {},
      settings: { apiKey: '', baseUrl: 'https://example.com', model: 'deepseek-flash', timeoutMs: 1000 },
    });
    expect(result.failed).toBe(true);
    expect(result.failure).toBe('missing_key');
    expect(result.enrichedCount).toBe(0);
  });

  it('按最多 25 笔分批调用并记录 source="asset" 的花费与逐批回调', async () => {
    const items = Array.from({ length: AI_CANDIDATE_BATCH_SIZE + 5 }, (_, i) =>
      tx({ id: `tx-batch-${i}`, note: `物品 ${i}` }),
    );
    const seenBatchSizes: number[] = [];
    const batchCallbacks: Array<{ processed: number; total: number; batchEnriched: number }> = [];
    const mockHttp = jest.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as ChatCompletionRequest;
      const userPayload = JSON.parse(body.messages[1]!.content) as { items: Array<{ i: number }> };
      seenBatchSizes.push(userPayload.items.length);
      return {
        ok: true,
        status: 200,
        json: async () =>
          makeCompletionResponse(
            {
              items: userPayload.items.map((p) => ({
                i: p.i,
                isAsset: true,
                confidence: 0.9,
                cleanName: `资产${p.i}`,
                categoryKey: 'phone',
                quantity: 1,
                reason: '耐用数码',
              })),
            },
            true,
          ),
      } as unknown as Response;
    });

    const persistCache = jest.fn(() => Promise.resolve());
    const result = await runIncrementalAiEnrichment({
      candidates: items,
      initialCache: {},
      settings: { apiKey: 'test-key', baseUrl: 'https://example.com', model: 'deepseek-flash', timeoutMs: 5000 },
      http: mockHttp as unknown as typeof fetch,
      persistCache,
      onBatchComplete: ({ processed, total, batchEnriched }) => {
        batchCallbacks.push({ processed, total, batchEnriched });
      },
    });

    expect(result.failed).toBe(false);
    expect(result.enrichedCount).toBe(AI_CANDIDATE_BATCH_SIZE + 5);
    expect(seenBatchSizes).toEqual([25, 5]);
    expect(batchCallbacks).toEqual([
      { processed: 25, total: 30, batchEnriched: 25 },
      { processed: 30, total: 30, batchEnriched: 5 },
    ]);
    expect(persistCache).toHaveBeenCalledTimes(2);
    expect(mockRecordLLMUsage).toHaveBeenCalledTimes(2);
    expect(mockRecordLLMUsage.mock.calls[0]?.[0]).toBe('asset');
    expect(mockRecordLLMUsage.mock.calls[1]?.[0]).toBe('asset');
  });

  it('网络异常时静默返回失败状态不崩溃', async () => {
    const classifier = createAiAssetCandidateClassifier(async () => {
      throw new ParseError('network', 'offline');
    }, 'deepseek-flash');

    const result = await runIncrementalAiEnrichment({
      candidates: [tx()],
      initialCache: {},
      classifier,
    });
    expect(result.failed).toBe(true);
    expect(result.failure).toBe('network');
  });
});

describe('mergeAiAssetCandidates', () => {
  it('抑制高置信非资产误报（移入 filteredOut），召回低分品牌资产并挂载 aiDraft', () => {
    const flight = tx({ id: 'tx-flight', amountBaseCents: 350_000, categoryName: '购物', note: '上海往返机票' }); // heuristic score=40
    const hotel = tx({ id: 'tx-hotel', amountBaseCents: 300_000, categoryName: '购物', note: '三亚酒店' }); // heuristic score=40
    const airpods = tx({ id: 'tx-airpods', amountBaseCents: 18_000, categoryName: '购物', note: 'AirPods 4' }); // heuristic score=10 (<40)
    const lowConfNonAsset = tx({ id: 'tx-unsure', amountBaseCents: 350_000, categoryName: '购物', note: '大额消费' }); // score=40
    const lowConfAsset = tx({ id: 'tx-maybe', amountBaseCents: 18_000, categoryName: '购物', note: '疑似用品' }); // score=10
    const minorNonAsset = tx({ id: 'tx-minor', amountBaseCents: 18_000, categoryName: '购物', note: '聚餐AA' }); // score=10, NOT heuristic

    const allExpenses = [flight, hotel, airpods, lowConfNonAsset, lowConfAsset, minorNonAsset];
    const heuristicBase = pickAssetCandidates(allExpenses, { limit: 100 });

    const aiCache: AiAssetCandidateCache = {
      'tx-flight': {
        txUpdatedAt: 10,
        isAsset: false,
        confidence: 0.95,
        cleanName: '机票',
        categoryKey: 'travel-gear',
        quantity: 1,
        reason: '机票非资产',
        analyzedAt: 100,
      },
      'tx-hotel': {
        txUpdatedAt: 10,
        isAsset: false,
        confidence: 0.8,
        cleanName: '酒店',
        categoryKey: 'other',
        quantity: 1,
        reason: '住宿消费',
        analyzedAt: 100,
      },
      'tx-airpods': {
        txUpdatedAt: 10,
        isAsset: true,
        confidence: 0.92,
        cleanName: 'AirPods 4',
        categoryKey: 'headphones',
        quantity: 1,
        reason: '耐用耳机',
        analyzedAt: 100,
      },
      'tx-unsure': {
        txUpdatedAt: 10,
        isAsset: false,
        confidence: 0.65, // < 0.8, keep
        cleanName: '大额消费',
        categoryKey: 'other',
        quantity: 1,
        reason: '不确定',
        analyzedAt: 100,
      },
      'tx-maybe': {
        txUpdatedAt: 10,
        isAsset: true,
        confidence: 0.55, // < 0.6, do not rescue
        cleanName: '疑似用品',
        categoryKey: 'other',
        quantity: 1,
        reason: '置信偏低',
        analyzedAt: 100,
      },
      'tx-minor': {
        txUpdatedAt: 10,
        isAsset: false,
        confidence: 0.95,
        cleanName: '聚餐',
        categoryKey: 'other',
        quantity: 1,
        reason: '餐饮消费',
        analyzedAt: 100,
      },
    };
    const updatedAtMap = new Map(allExpenses.map((item) => [item.id, 10]));

    const merged = mergeAiAssetCandidates(allExpenses, heuristicBase, aiCache, {
      txUpdatedAtMap: updatedAtMap,
      sort: 'score',
    });

    expect(merged.candidates.map((c) => c.transaction.id).sort()).toEqual(['tx-airpods', 'tx-unsure']);
    const rescued = merged.candidates.find((c) => c.transaction.id === 'tx-airpods')!;
    expect(rescued.aiDraft).toMatchObject({
      cleanName: 'AirPods 4',
      categoryKey: 'headphones',
      quantity: 1,
      reason: '耐用耳机',
      confidence: 0.92,
    });

    expect(merged.filteredOut.map((c) => c.transaction.id).sort()).toEqual(['tx-flight', 'tx-hotel']);
    expect(merged.filteredOut.every((c) => c.aiFilteredOut === true)).toBe(true);
  });

  it('updatedAt 不一致时忽略过期缓存条目', () => {
    const item = tx({ id: 'tx-stale', amountBaseCents: 350_000, note: '旧备注' });
    const heuristicBase = pickAssetCandidates([item]);
    const aiCache: AiAssetCandidateCache = {
      'tx-stale': {
        txUpdatedAt: 10,
        isAsset: false,
        confidence: 0.99,
        cleanName: '旧判断',
        categoryKey: 'other',
        quantity: 1,
        reason: '非资产',
        analyzedAt: 100,
      },
    };
    const merged = mergeAiAssetCandidates([item], heuristicBase, aiCache, {
      txUpdatedAtMap: new Map([['tx-stale', 20]]),
    });
    expect(merged.candidates).toHaveLength(1);
    expect(merged.filteredOut).toHaveLength(0);
  });
});

describe('transactionToAssetInput with aiDraft', () => {
  it('使用 AI cleanName / 叶子分类 / quantity，并在名称变化时保留原始备注', () => {
    const source = tx({
      id: 'tx-chairs',
      amountBaseCents: 199_600,
      dateKey: '2026-11-10',
      categoryName: '家居',
      note: '  宜家双十一凑单购买4把餐椅顺丰包邮  ',
    });
    const input = transactionToAssetInput(source, {
      cleanName: '宜家餐椅',
      categoryKey: 'furniture',
      quantity: 4,
    });
    expect(input).toEqual({
      name: '宜家餐椅',
      category: 'furniture',
      quantity: 4,
      costCents: 199_600,
      acquiredDateKey: '2026-11-10',
      note: '宜家双十一凑单购买4把餐椅顺丰包邮',
      sourceTransactionId: 'tx-chairs',
    });
    expect(validateAssetInput(input)).toBeNull();
  });

  it('cleanName 与原备注相同或未传 aiDraft 时 note 为空', () => {
    const source = tx({ note: 'MacBook Pro' });
    expect(
      transactionToAssetInput(source, {
        cleanName: 'MacBook Pro',
        categoryKey: 'laptop',
        quantity: 1,
      }).note,
    ).toBe('');
    expect(transactionToAssetInput(source).note).toBe('');
  });

  it('非法叶子分类回退 guessAssetCategory，数量夹紧 >= 1', () => {
    const source = tx({ categoryName: '数码', note: '新耳机' });
    const input = transactionToAssetInput(source, {
      cleanName: '新耳机',
      categoryKey: 'unknown-leaf',
      quantity: 0,
    });
    expect(input.category).toBe('electronics');
    expect(input.quantity).toBe(1);
  });
});

describe('UI copy hygiene', () => {
  it('文案不包含模型服务商名称', () => {
    const allStrings = JSON.stringify(AI_CANDIDATE_COPY).toLowerCase();
    expect(allStrings).not.toContain('deepseek');
    expect(allStrings).not.toContain('openai');
  });
});
