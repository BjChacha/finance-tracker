import { z } from 'zod';
import { getSetting, setSetting } from '@/db/settings';
import {
  completedModelContent,
  ParseError,
  type ChatCompletionRequest,
  type ChatCompletionTransport,
  type ParseFailure,
} from '@/features/llm/chat';
import { recordLLMUsage } from '@/features/llm-usage';
import {
  createDeepSeekTransport,
  DEEPSEEK_SETTINGS,
  type DeepSeekSettings,
} from '@/features/transactions/natural-language/deepseek';
import type { TxListItem } from '@/features/transactions/repository';
import {
  candidateRange,
  guessAssetCategory,
  isNegativeCategoryOrNote,
  scoreAssetCandidate,
  type AiAssetCandidateCache,
  type AiAssetCandidateEntry,
} from './candidates';
import { ASSET_CATEGORY_DEFINITIONS, isAssetCategoryKey } from './meta';

/** 语义资产发现的增量缓存（settings 表） */
export const AI_CANDIDATES_CACHE_SETTING_KEY = 'personalAssets.aiCandidates.v1';
export const AI_CANDIDATES_CACHE_MAX_ENTRIES = 1500;
export const AI_CANDIDATE_BATCH_SIZE = 25;
export const AI_COARSE_MIN_SCORE = 15;
export const AI_COARSE_MIN_AMOUNT_CENTS = 15_000;
export const AI_CANDIDATE_NAME_MAX_LEN = 20;
export const AI_CANDIDATE_REASON_MAX_LEN = 12;

const MAX_RESPONSE_CHARS = 32_768;
const MAX_NOTE_PAYLOAD_CHARS = 120;

/** 界面文案（模块内聚，绝不出现模型服务商名称） */
export const AI_CANDIDATE_COPY = {
  enriching: (count: number) => `正在语义识别 ${count} 笔新消费…`,
  enrichingProgress: (done: number, total: number) => `正在语义识别（${done}/${total}）…`,
  refreshLabel: '重新语义识别',
  smartReasonPrefix: '智能',
  filteredToggle: (count: number) => `已智能过滤 ${count} 笔非资产消费`,
  filteredHint: '展开后可勾选加入生成或编辑，避免误过滤',
  rescueAction: '加入候选',
  originalNotePrefix: '原备注：',
  quantityBadge: (qty: number) => `×${qty}`,
} as const;

export type LeafAssetCategoryInfo = {
  key: string;
  label: string;
  parentKey: string;
  parentLabel: string;
};

/** 提取 meta.ts 中全部二级叶子分类（用于 prompt 白名单） */
export function listLeafAssetCategories(): LeafAssetCategoryInfo[] {
  const result: LeafAssetCategoryInfo[] = [];
  for (const parent of ASSET_CATEGORY_DEFINITIONS) {
    for (const leaf of parent.children) {
      result.push({
        key: leaf.key,
        label: leaf.label,
        parentKey: parent.key,
        parentLabel: parent.label,
      });
    }
  }
  return result;
}

/** 构造给模型的叶子分类白名单文本 */
export function buildLeafCategoryWhitelistText(): string {
  return ASSET_CATEGORY_DEFINITIONS.map(
    (parent) =>
      `${parent.label}: ${parent.children.map((leaf) => `${leaf.key}(${leaf.label})`).join(', ')}`,
  ).join('\n');
}

const CHINA_MOBILE_RE = /(?<!\d)(?:\+?86[-\s]?)?1[3-9]\d[-\s]?\d{4}[-\s]?\d{4}(?!\d)/g;
const LANDLINE_RE = /(?<!\d)0\d{2,3}[-\s]\d{7,8}(?!\d)/g;
const SPACED_LONG_NUMBER_RE = /(?<!\d)\d{4}(?:[-\s]\d{4}){2,}(?:[-\s]\d{1,4})?(?!\d)/g;
const LONG_DIGIT_RUN_RE = /(?<!\d)\d{10,}(?!\d)/g;
const MULTI_SPACE_RE = /\s{2,}/g;

/**
 * 脱敏备注：移除手机号、固话、长卡号/订单号（≥10 位数字），
 * 保留品牌型号（如 iPhone 16 Pro、Sony A7C2、RTX 4090）。
 */
export function redactNoteForAssetAi(note: string | null | undefined): string {
  if (!note) return '';
  const redacted = note
    .replace(CHINA_MOBILE_RE, ' ')
    .replace(LANDLINE_RE, ' ')
    .replace(SPACED_LONG_NUMBER_RE, ' ')
    .replace(LONG_DIGIT_RUN_RE, ' ')
    .replace(MULTI_SPACE_RE, ' ')
    .trim();
  return redacted.length > MAX_NOTE_PAYLOAD_CHARS
    ? redacted.slice(0, MAX_NOTE_PAYLOAD_CHARS)
    : redacted;
}

/** 出站单项负载：严格仅含 5 个字段，绝不含 txId/dateKey/accountName/projectName */
export type RedactedAssetCandidatePayloadItem = {
  i: number;
  amountYuan: number;
  category: string;
  parentCategory: string;
  note: string;
};

export function buildRedactedCandidatePayload(
  batch: readonly TxListItem[],
): RedactedAssetCandidatePayloadItem[] {
  return batch.map((tx, i) => ({
    i,
    amountYuan: Number((tx.amountBaseCents / 100).toFixed(2)),
    category: tx.categoryName ?? '',
    parentCategory: tx.parentCategoryName ?? '',
    note: redactNoteForAssetAi(tx.note),
  }));
}

function toIdSet(value: ReadonlySet<string> | readonly string[] | undefined): ReadonlySet<string> {
  if (!value) return new Set<string>();
  if (value instanceof Set) return value;
  return new Set(value);
}

export type CoarsePreFilterOptions = {
  linkedTransactionIds?: ReadonlySet<string> | readonly string[];
  ignoredTransactionIds?: ReadonlySet<string> | readonly string[];
  aiCache?: AiAssetCandidateCache;
  txUpdatedAtMap?: ReadonlyMap<string, number>;
  /** 可选时间窗天数（0 = 所有） */
  rangeDays?: number;
  today?: string;
  /** 若提供，只返回该日期及之后的交易 */
  rangeStart?: string;
};

/**
 * 本地高召回粗筛：选出当前时间窗内尚未以最新 updatedAt 分析过的疑似资产消费。
 * 规则：
 * - 仅 expense、未关联资产、未忽略；
 * - 未命中缓存或 updatedAt 变更；
 * - scoreAssetCandidate(tx).score >= 15，或
 *   (amountBaseCents >= 15000 && 非负向分类/备注 && !recurringRuleId && 备注非空)。
 */
export function selectCoarseAssetCandidates(
  transactions: readonly TxListItem[],
  options: CoarsePreFilterOptions = {},
): TxListItem[] {
  const linked = toIdSet(options.linkedTransactionIds);
  const ignored = toIdSet(options.ignoredTransactionIds);
  const aiCache = options.aiCache ?? {};
  const rangeStart =
    options.rangeStart !== undefined
      ? options.rangeStart
      : options.rangeDays !== undefined
        ? candidateRange(options.rangeDays, options.today).start
        : null;

  const selected: TxListItem[] = [];
  for (const tx of transactions) {
    if (tx.type !== 'expense') continue;
    if (linked.has(tx.id) || ignored.has(tx.id)) continue;
    if (rangeStart !== null && tx.dateKey < rangeStart) continue;

    const currentUpdatedAt = options.txUpdatedAtMap?.get(tx.id) ?? 0;
    const cached = aiCache[tx.id];
    if (cached && cached.txUpdatedAt === currentUpdatedAt) continue;

    const scored = scoreAssetCandidate(tx);
    if (scored === null) continue;

    const byScore = scored.score >= AI_COARSE_MIN_SCORE;
    const byHighRecall =
      tx.amountBaseCents >= AI_COARSE_MIN_AMOUNT_CENTS &&
      !isNegativeCategoryOrNote(tx) &&
      !tx.recurringRuleId &&
      tx.note.trim().length > 0;

    if (byScore || byHighRecall) {
      selected.push(tx);
    }
  }

  selected.sort(
    (a, b) =>
      (a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : 0) ||
      b.amountBaseCents - a.amountBaseCents ||
      (a.id < b.id ? -1 : 1),
  );
  return selected;
}

export function chunkCandidates<T>(
  items: readonly T[],
  batchSize = AI_CANDIDATE_BATCH_SIZE,
): T[][] {
  const size = Math.max(1, Math.trunc(batchSize));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/** 构造系统提示词（包含 meta.ts 精确叶子分类白名单） */
export function buildAssetDiscoverySystemPrompt(): string {
  return [
    '你是个人资产台账助手。请判断每笔支出是否购入了「耐用个人资产」（值得单独记录持有/折旧/出售的实物或长期数字资产）。',
    '算作资产的例子：手机、电脑、平板、耳机、相机、游戏机、显示器、智能手表、键鼠、大家电/小家电、家具、厨具、自行车/电动车/汽车、服饰/鞋靴/箱包（尤其是耐用品/品牌单品如始祖鸟/Lululemon/Hoka）、珠宝首饰/贵金属、运动/露营/健身器材、乐器、实体图书、手办潮玩、永久买断软件/长期会员。',
    '不算资产的例子：机票、高铁、打车、加油、停车、酒店民宿、旅游门票、餐饮聚餐外卖咖啡、生鲜超市日用品消耗品、房租水电物业话费宽带、医疗挂号药品体检、美容美发、维修保养、红包礼金捐赠、转账还款手续费。',
    '请识别常见品牌和型号（如 iPhone 16 Pro、Sony A7C2、Switch、AirPods、戴森、始祖鸟、宜家 等）。',
    '请严格输出 JSON 对象，格式为：{"items":[{"i":0,"isAsset":true,"confidence":0.95,"cleanName":"精简商品名","categoryKey":"叶子key","quantity":1,"reason":"简短理由"}]}',
    '字段约束：',
    '- i：必须与输入中的 i 一一对应。',
    '- isAsset：布尔值。',
    '- confidence：0 到 1 之间的小数。',
    '- cleanName：精简资产名称，不超过 20 个字；去掉“京东购买/顺丰包邮/凑单”等废话，保留品牌型号。非资产可留空或简写。',
    '- categoryKey：必须严格从下方叶子 key 中选一个最贴切的英文 key。',
    '- quantity：从备注推断购买件数（如“两双跑鞋”→2、“4把椅子”→4），无法推断时为 1，必须为 >=1 的整数。',
    '- reason：简短中文理由，不超过 12 个字（如“耐用数码”、“品牌服饰”、“机票住宿非资产”、“餐饮聚餐”）。',
    '',
    '可选叶子 categoryKey 白名单：',
    buildLeafCategoryWhitelistText(),
  ].join('\n');
}

export function buildAiAssetCandidatesRequest(
  payloadItems: readonly RedactedAssetCandidatePayloadItem[],
  model: string,
): ChatCompletionRequest {
  return {
    model,
    temperature: 0.1,
    max_tokens: 2048,
    response_format: { type: 'json_object' },
    thinking: { type: 'disabled' },
    messages: [
      { role: 'system', content: buildAssetDiscoverySystemPrompt() },
      { role: 'user', content: JSON.stringify({ items: payloadItems }) },
    ],
  };
}

const rawAiCandidateItemSchema = z.object({
  i: z.number().int().min(0),
  isAsset: z.boolean(),
  confidence: z.number().finite().min(0).max(1),
  cleanName: z.string().max(120).optional().default(''),
  categoryKey: z.string().max(80).optional().default(''),
  quantity: z.number().finite().optional().default(1),
  reason: z.string().max(60).optional().default(''),
});

const rawAiCandidateResponseSchema = z.object({
  items: z.array(rawAiCandidateItemSchema),
});

export type DecodedAiCandidateResult = {
  txId: string;
  entry: AiAssetCandidateEntry;
};

/** 裁剪字符串长度并去首尾空白 */
function clipText(value: string, maxLen: number): string {
  const trimmed = value.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

/**
 * 严格用 Zod 解码模型返回的 JSON，并按交易上下文完成白名单校验与数值夹紧。
 */
export function decodeAiAssetCandidatesResponse(
  content: string,
  batch: readonly TxListItem[],
  options: {
    txUpdatedAtMap?: ReadonlyMap<string, number>;
    analyzedAt?: number;
  } = {},
): DecodedAiCandidateResult[] {
  if (content.length > MAX_RESPONSE_CHARS) {
    throw new ParseError('invalid_response', 'Asset discovery response exceeds size limit');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new ParseError('invalid_response', 'Asset discovery response is not valid JSON');
  }
  const result = rawAiCandidateResponseSchema.safeParse(parsed);
  if (!result.success) {
    throw new ParseError('invalid_response', 'Asset discovery response does not match schema');
  }

  const analyzedAt = options.analyzedAt ?? Date.now();
  const seen = new Set<number>();
  const decoded: DecodedAiCandidateResult[] = [];

  for (const item of result.data.items) {
    if (item.i < 0 || item.i >= batch.length) continue;
    if (seen.has(item.i)) continue;
    seen.add(item.i);

    const tx = batch[item.i]!;
    const rawKey = item.categoryKey.trim();
    const categoryKey = isAssetCategoryKey(rawKey) ? rawKey : guessAssetCategory(tx);
    const quantity = Math.max(1, Math.min(999, Math.round(item.quantity)));
    const fallbackName = tx.note.trim() || tx.categoryName || '资产';
    const cleanName = clipText(item.cleanName || fallbackName, AI_CANDIDATE_NAME_MAX_LEN);
    const reason = clipText(item.reason, AI_CANDIDATE_REASON_MAX_LEN);
    const confidence = Math.max(0, Math.min(1, item.confidence));
    const txUpdatedAt = options.txUpdatedAtMap?.get(tx.id) ?? 0;

    decoded.push({
      txId: tx.id,
      entry: {
        txUpdatedAt,
        isAsset: item.isAsset,
        confidence,
        cleanName,
        categoryKey,
        quantity,
        reason,
        analyzedAt,
      },
    });
  }

  return decoded;
}

/** 校验并清洗持久化缓存，丢弃损坏条目 */
export function parseAiCandidateCache(raw: unknown): AiAssetCandidateCache {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const cache: AiAssetCandidateCache = {};
  for (const [txId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!txId || !value || typeof value !== 'object' || Array.isArray(value)) continue;
    const item = value as Partial<AiAssetCandidateEntry>;
    if (
      typeof item.txUpdatedAt !== 'number' ||
      !Number.isFinite(item.txUpdatedAt) ||
      typeof item.isAsset !== 'boolean' ||
      typeof item.confidence !== 'number' ||
      !Number.isFinite(item.confidence) ||
      typeof item.cleanName !== 'string' ||
      typeof item.categoryKey !== 'string' ||
      typeof item.quantity !== 'number' ||
      !Number.isFinite(item.quantity) ||
      typeof item.reason !== 'string' ||
      typeof item.analyzedAt !== 'number' ||
      !Number.isFinite(item.analyzedAt)
    ) {
      continue;
    }
    cache[txId] = {
      txUpdatedAt: item.txUpdatedAt,
      isAsset: item.isAsset,
      confidence: Math.max(0, Math.min(1, item.confidence)),
      cleanName: clipText(item.cleanName, AI_CANDIDATE_NAME_MAX_LEN),
      categoryKey: item.categoryKey,
      quantity: Math.max(1, Math.round(item.quantity)),
      reason: clipText(item.reason, AI_CANDIDATE_REASON_MAX_LEN),
      analyzedAt: item.analyzedAt,
    };
  }
  return cache;
}

/** 限制缓存条目上限（默认 1500），超出时淘汰 analyzedAt 最旧的条目 */
export function pruneAiCandidateCache(
  cache: AiAssetCandidateCache,
  maxEntries = AI_CANDIDATES_CACHE_MAX_ENTRIES,
): AiAssetCandidateCache {
  const entries = Object.entries(cache);
  if (entries.length <= maxEntries) return cache;
  entries.sort((a, b) => a[1].analyzedAt - b[1].analyzedAt || (a[0] < b[0] ? -1 : 1));
  const kept = entries.slice(entries.length - Math.max(0, maxEntries));
  const next: AiAssetCandidateCache = {};
  for (const [id, entry] of kept) {
    next[id] = entry;
  }
  return next;
}

export async function readAiCandidateCache(): Promise<AiAssetCandidateCache> {
  const raw = await getSetting<unknown>(AI_CANDIDATES_CACHE_SETTING_KEY);
  return parseAiCandidateCache(raw);
}

export async function writeAiCandidateCache(cache: AiAssetCandidateCache): Promise<void> {
  const pruned = pruneAiCandidateCache(cache);
  await setSetting(AI_CANDIDATES_CACHE_SETTING_KEY, pruned);
}

export const AI_ASSET_DISCOVERY_SETTINGS: DeepSeekSettings = {
  ...DEEPSEEK_SETTINGS,
  timeoutMs: 30_000,
};

export function isAiAssetDiscoveryConfigured(
  settings: DeepSeekSettings = AI_ASSET_DISCOVERY_SETTINGS,
): boolean {
  return settings.apiKey.trim().length > 0;
}

/** 单批次分类器工厂（便于单测注入 mock transport） */
export function createAiAssetCandidateClassifier(
  transport: ChatCompletionTransport,
  model: string,
) {
  return async function classifyBatch(
    batch: readonly TxListItem[],
    options: {
      signal?: AbortSignal;
      txUpdatedAtMap?: ReadonlyMap<string, number>;
      analyzedAt?: number;
    } = {},
  ): Promise<DecodedAiCandidateResult[]> {
    if (batch.length === 0) return [];
    const payload = buildRedactedCandidatePayload(batch);
    const response = await transport(
      buildAiAssetCandidatesRequest(payload, model),
      options.signal,
    );
    const content = completedModelContent(response);
    return decodeAiAssetCandidatesResponse(content, batch, {
      txUpdatedAtMap: options.txUpdatedAtMap,
      analyzedAt: options.analyzedAt,
    });
  };
}

export type EnrichmentResult = {
  cache: AiAssetCandidateCache;
  enrichedCount: number;
  failed: boolean;
  failure?: ParseFailure | 'aborted';
};

export type RunIncrementalEnrichmentOptions = {
  candidates: readonly TxListItem[];
  initialCache: AiAssetCandidateCache;
  txUpdatedAtMap?: ReadonlyMap<string, number>;
  signal?: AbortSignal;
  settings?: DeepSeekSettings;
  http?: typeof fetch;
  /** 自定义分类器（仅测试注入用）；缺省走 createDeepSeekTransport + recordLLMUsage('asset', ...) */
  classifier?: ReturnType<typeof createAiAssetCandidateClassifier>;
  /** 覆盖缓存持久化（默认写 settings 表） */
  persistCache?: (cache: AiAssetCandidateCache) => Promise<void>;
  /** 每完成一个批次回调一次，用于及时刷新 UI */
  onBatchComplete?: (info: {
    cache: AiAssetCandidateCache;
    processed: number;
    total: number;
    batchEnriched: number;
  }) => void;
};

/**
 * 增量批量调用模型并实时回写缓存。
 * - 缺 key 或离线/超时/鉴权失败时静默降级返回，绝不抛错崩溃；
 * - 每批最多 25 笔，使用 recordLLMUsage('asset', ...) 独立记录花费。
 */
export async function runIncrementalAiEnrichment(
  options: RunIncrementalEnrichmentOptions,
): Promise<EnrichmentResult> {
  const settings = options.settings ?? AI_ASSET_DISCOVERY_SETTINGS;
  let cache: AiAssetCandidateCache = { ...options.initialCache };

  if (options.candidates.length === 0) {
    return { cache, enrichedCount: 0, failed: false };
  }

  if (!options.classifier && !isAiAssetDiscoveryConfigured(settings)) {
    return { cache, enrichedCount: 0, failed: true, failure: 'missing_key' };
  }

  const persist = options.persistCache ?? writeAiCandidateCache;
  const batches = chunkCandidates(options.candidates, AI_CANDIDATE_BATCH_SIZE);
  const total = options.candidates.length;
  let processed = 0;
  let enrichedCount = 0;

  for (const batch of batches) {
    if (options.signal?.aborted) {
      return { cache, enrichedCount, failed: true, failure: 'aborted' };
    }

    const at = new Date();
    const classify =
      options.classifier ??
      createAiAssetCandidateClassifier(
        createDeepSeekTransport(settings, options.http ?? fetch, (model, usage) => {
          void recordLLMUsage('asset', model, usage, at).catch((error) => {
            console.warn('[llm-usage] Failed to record asset discovery usage', error);
          });
        }),
        settings.model,
      );

    try {
      const results = await classify(batch, {
        signal: options.signal,
        txUpdatedAtMap: options.txUpdatedAtMap,
        analyzedAt: at.getTime(),
      });

      let batchEnriched = 0;
      if (results.length > 0) {
        const nextCache: AiAssetCandidateCache = { ...cache };
        for (const { txId, entry } of results) {
          nextCache[txId] = entry;
          batchEnriched += 1;
        }
        cache = pruneAiCandidateCache(nextCache);
        await persist(cache).catch(() => {});
        enrichedCount += batchEnriched;
      }

      processed += batch.length;
      options.onBatchComplete?.({ cache, processed, total, batchEnriched });
    } catch (error) {
      if (options.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
        return { cache, enrichedCount, failed: true, failure: 'aborted' };
      }
      const failure: ParseFailure = error instanceof ParseError ? error.failure : 'network';
      return { cache, enrichedCount, failed: true, failure };
    }
  }

  return { cache, enrichedCount, failed: false };
}
