import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { REGISTRY, type IconName } from '@/components/Icon';
import { db } from '@/db/client';
import { categories, transactions, type Category, type CategoryType } from '@/db/schema';
import { getSetting, setSetting } from '@/db/settings';
import {
  completedModelContent,
  ParseError,
  type ChatCompletionRequest,
  type ChatCompletionTransport,
  type ParseFailure,
} from '@/features/llm/chat';
import { recordLLMUsage } from '@/features/llm-usage/repository';
import {
  createDeepSeekTransport,
  DEEPSEEK_SETTINGS,
  type DeepSeekSettings,
} from '@/features/transactions/natural-language/deepseek';
import { dayjs } from '@/lib/date';
import {
  AUTO_SUGGESTION_INTERVAL_MS,
  CATEGORY_AI_SUGGESTIONS_KEY,
  CATEGORY_AI_SUGGESTIONS_META_KEY,
  CATEGORY_DISMISSED_SUGGESTIONS_KEY,
  MAX_ADD_SUGGESTIONS,
  MAX_DISMISSED_SUGGESTION_KEYS,
  MAX_NOTE_CLUSTERS,
  MAX_REMOVE_SUGGESTIONS,
  MIN_LEDGER_TX_FOR_REMOVAL,
  MIN_RECENT_TX_FOR_AUTO,
  REMOVAL_WINDOW_DAYS,
  SUGGESTION_FAILURE_BACKOFF_MS,
  SUGGESTION_PERIOD_DAYS,
  addSuggestionKey,
  normalizeCategoryName,
  removeSuggestionKey,
  type CategoryAddSuggestion,
  type CategoryRemoveSuggestion,
  type CategorySuggestionsMeta,
  type CategorySuggestionsRunResult,
  type CategorySuggestionsStore,
  type CategoryUsageStat,
  type NoteCluster,
  type RawTxNoteRow,
} from './suggestion-types';

/**
 * 分类智能建议引擎：
 * 1. 本地确定性聚合近 90 天非转账交易备注并脱敏（移除手机号、固话、长卡号/订单号；
 *    绝不发送原始日期、账户名、项目名或交易 ID）；
 * 2. 本地离线检测长期未使用的叶子分类（无 API key 也可独立产出「建议移除」）；
 * 3. 可选调用模型分析脱敏摘要，产出「建议新增 / 建议移除」，经严格 Zod 校验与本地落地核对；
 * 4. 所有状态保存在 settings 表中，不新增 SQLite 迁移、不改动备份 schema、不静默改写账本。
 */

export const CATEGORY_SUGGEST_SETTINGS: DeepSeekSettings = {
  ...DEEPSEEK_SETTINGS,
  timeoutMs: 30_000,
};

export const VALID_ICON_NAMES: readonly IconName[] = Object.keys(REGISTRY) as IconName[];
const VALID_ICON_SET = new Set<string>(VALID_ICON_NAMES);

const FALLBACK_CATEGORY_NAMES = new Set(['其他', '其他支出', '其他收入', '补记漏记']);

const SUGGESTION_COLOR_PALETTE = [
  '#10B981',
  '#3B82F6',
  '#F97316',
  '#8B5CF6',
  '#06B6D4',
  '#EC4899',
  '#F59E0B',
] as const;

const MAX_RESPONSE_CHARS = 32_768;
const MAX_PAYLOAD_CHARS = 18_000;
const MAX_NOTE_DISPLAY_CHARS = 32;
const MAX_REASON_CHARS = 45;

const CHINA_MOBILE_RE = /(?<!\d)(?:\+?86[-\s]?)?1[3-9]\d[-\s]?\d{4}[-\s]?\d{4}(?!\d)/g;
const LANDLINE_RE = /(?<!\d)0\d{2,3}[-\s]\d{7,8}(?!\d)/g;
const SPACED_LONG_NUMBER_RE = /(?<!\d)\d{4}(?:[-\s]\d{4}){2,}(?:[-\s]\d{1,4})?(?!\d)/g;
const LONG_DIGIT_RUN_RE = /(?<!\d)\d{10,}(?!\d)/g;
const MULTI_SPACE_RE = /\s{2,}/g;
const EDGE_PUNCT_RE = /^[\s\-_.,，。；;、:：!！?？/\\|()（）【】[\]]+|[\s\-_.,，。；;、:：!！?？/\\|()（）【】[\]]+$/g;
const PURE_DIGITS_RE = /^\d+$/;

const EMPTY_META: CategorySuggestionsMeta = {
  lastAttemptAt: null,
  lastSuccessAt: null,
  lastFailureAt: null,
};

/* ------------------------------ 脱敏与聚合 ------------------------------ */

/** 移除手机号、固话、长卡号/订单号（≥10 位数字），避免隐私外发 */
export function redactNoteForCategorySuggest(note: string | null | undefined): string {
  if (!note) return '';
  return note
    .replace(CHINA_MOBILE_RE, ' ')
    .replace(LANDLINE_RE, ' ')
    .replace(SPACED_LONG_NUMBER_RE, ' ')
    .replace(LONG_DIGIT_RUN_RE, ' ')
    .replace(MULTI_SPACE_RE, ' ')
    .trim();
}

/** 规范化备注短语，用于本地聚类 */
export function normalizeNotePhrase(note: string | null | undefined): string {
  const redacted = redactNoteForCategorySuggest(note);
  if (!redacted) return '';
  return redacted
    .replace(EDGE_PUNCT_RE, '')
    .replace(MULTI_SPACE_RE, ' ')
    .toLowerCase();
}

function displayNoteSnippet(note: string): string {
  const redacted = redactNoteForCategorySuggest(note).replace(EDGE_PUNCT_RE, '').trim();
  return redacted.length > MAX_NOTE_DISPLAY_CHARS
    ? redacted.slice(0, MAX_NOTE_DISPLAY_CHARS)
    : redacted;
}

/** 过滤纯数字等无意义短语（脱敏后不携带可归纳的信息） */
function isMeaningfulNotePhrase(phrase: string): boolean {
  return phrase.length > 0 && !PURE_DIGITS_RE.test(phrase);
}

export function isFallbackCategoryName(name: string): boolean {
  return FALLBACK_CATEGORY_NAMES.has(name.trim());
}

/** 把近 90 天收支交易备注聚类成最多 60 条脱敏摘要 */
export function aggregateNoteClusters(
  rows: readonly RawTxNoteRow[],
  categoryById: ReadonlyMap<string, Category>,
  maxClusters = MAX_NOTE_CLUSTERS,
): NoteCluster[] {
  type Bucket = {
    note: string;
    count: number;
    totalCents: number;
    currentCategory: string;
    parentCategory: string | null;
    type: 'expense' | 'income';
  };
  const buckets = new Map<string, Bucket>();

  for (const row of rows) {
    const phrase = normalizeNotePhrase(row.note);
    if (!isMeaningfulNotePhrase(phrase)) continue;
    const cat = row.categoryId ? categoryById.get(row.categoryId) : undefined;
    const currentCategory = cat?.name ?? '未分类';
    const parentCategory =
      cat?.parentId ? (categoryById.get(cat.parentId)?.name ?? null) : null;
    const bucketKey = `${row.type}\0${row.categoryId ?? ''}\0${phrase}`;
    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.count += 1;
      existing.totalCents += Math.max(0, row.amountBaseCents);
    } else {
      buckets.set(bucketKey, {
        note: displayNoteSnippet(row.note),
        count: 1,
        totalCents: Math.max(0, row.amountBaseCents),
        currentCategory,
        parentCategory,
        type: row.type,
      });
    }
  }

  return [...buckets.values()]
    .map((bucket) => ({
      note: bucket.note,
      count: bucket.count,
      totalYuan: Number((bucket.totalCents / 100).toFixed(2)),
      currentCategory: bucket.currentCategory,
      parentCategory: bucket.parentCategory,
      type: bucket.type,
    }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        b.totalYuan - a.totalYuan ||
        a.note.localeCompare(b.note, 'zh-CN'),
    )
    .slice(0, Math.max(0, maxClusters));
}

/** 构造所有未归档分类的使用统计 */
export function buildCategoryUsageStats(
  activeCategories: readonly Category[],
  counts180d: ReadonlyMap<string, number>,
  countsAllTime: ReadonlyMap<string, number>,
): CategoryUsageStat[] {
  const byId = new Map(activeCategories.map((c) => [c.id, c]));
  const childCountById = new Map<string, number>();
  for (const cat of activeCategories) {
    if (cat.parentId && byId.has(cat.parentId)) {
      childCountById.set(cat.parentId, (childCountById.get(cat.parentId) ?? 0) + 1);
    }
  }
  return activeCategories.map((cat) => ({
    id: cat.id,
    name: cat.name,
    type: cat.type,
    parentId: cat.parentId,
    parentName: cat.parentId ? (byId.get(cat.parentId)?.name ?? null) : null,
    icon: cat.icon,
    color: cat.color,
    isPreset: cat.isPreset === 1,
    childCount: childCountById.get(cat.id) ?? 0,
    txCount180d: counts180d.get(cat.id) ?? 0,
    totalTxCount: countsAllTime.get(cat.id) ?? 0,
  }));
}

/** 确定性数据指纹（FNV-1a 32-bit hex，兼容 Hermes / Node，无需 crypto） */
export function computeCategorySuggestionSignature(input: {
  noteClusters: readonly NoteCluster[];
  categoryStats: readonly CategoryUsageStat[];
  recentTxCount: number;
}): string {
  const parts = [
    `r:${input.recentTxCount}`,
    ...input.categoryStats
      .map((s) => `c:${s.id}:${s.name}:${s.txCount180d}:${s.totalTxCount}:${s.childCount}`)
      .sort(),
    ...input.noteClusters
      .map((n) => `n:${n.type}:${n.currentCategory}:${n.note}:${n.count}:${n.totalYuan}`)
      .sort(),
  ];
  const joined = parts.join('|');
  let hash = 0x811c9dc5;
  for (let i = 0; i < joined.length; i++) {
    hash ^= joined.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/* ------------------------------ 离线移除检测 ------------------------------ */

export type OfflineRemovalOptions = {
  totalLedgerTxCount: number;
  dismissedKeys?: ReadonlySet<string>;
  maxItems?: number;
};

/**
 * 100% 离线确定性检测长期未使用/闲置的叶子分类：
 * - 账本总交易数 < 30 时直接不产出（避免新用户被预置分类刷屏）；
 * - 仅针对未归档、无活跃子分类、非兜底分类（「其他」「其他支出」「其他收入」「补记漏记」）；
 * - 近 180 天 0 笔交易（含历史从未使用）；
 * - 优先自建分类、历史 0 笔、二级子分类；最多返回 3 个。
 */
export function detectOfflineRemovalCandidates(
  stats: readonly CategoryUsageStat[],
  options: OfflineRemovalOptions,
): CategoryRemoveSuggestion[] {
  if (options.totalLedgerTxCount < MIN_LEDGER_TX_FOR_REMOVAL) return [];
  const dismissed = options.dismissedKeys ?? new Set<string>();
  const maxItems = Math.max(0, options.maxItems ?? MAX_REMOVE_SUGGESTIONS);

  const candidates = stats.filter((stat) => {
    if (stat.childCount > 0) return false;
    if (isFallbackCategoryName(stat.name)) return false;
    if (stat.txCount180d > 0) return false;
    if (dismissed.has(removeSuggestionKey(stat.id))) return false;
    return true;
  });

  candidates.sort((a, b) => {
    const aPreset = a.isPreset ? 1 : 0;
    const bPreset = b.isPreset ? 1 : 0;
    if (aPreset !== bPreset) return aPreset - bPreset;
    const aZero = a.totalTxCount === 0 ? 0 : 1;
    const bZero = b.totalTxCount === 0 ? 0 : 1;
    if (aZero !== bZero) return aZero - bZero;
    const aLeafSub = a.parentId ? 0 : 1;
    const bLeafSub = b.parentId ? 0 : 1;
    if (aLeafSub !== bLeafSub) return aLeafSub - bLeafSub;
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  return candidates.slice(0, maxItems).map((stat) => ({
    key: removeSuggestionKey(stat.id),
    categoryId: stat.id,
    categoryName: stat.name,
    type: stat.type,
    parentCategoryName: stat.parentName,
    icon: stat.icon,
    color: stat.color,
    reason:
      stat.totalTxCount === 0
        ? '历史 0 笔记录，归档后更清爽'
        : `近${REMOVAL_WINDOW_DAYS}天 0 笔记录（历史共${stat.totalTxCount}笔）`,
    mergeTargetId: null,
    mergeTargetName: null,
    txCount180d: stat.txCount180d,
    totalTxCount: stat.totalTxCount,
    isPreset: stat.isPreset,
    source: 'offline',
  }));
}

/* ------------------------------ 模型提示词与解析 ------------------------------ */

export type CategorySuggestSnapshot = {
  noteClusters: NoteCluster[];
  categoryStats: CategoryUsageStat[];
  recentTxCount: number;
  totalLedgerTxCount: number;
  dataSignature: string;
};

const rawAddSchema = z.object({
  name: z.string().min(1).max(30),
  type: z.enum(['expense', 'income']),
  parentCategoryName: z.string().max(40).nullable().optional(),
  icon: z.string().max(60).optional().default('tag'),
  reason: z.string().max(120),
  sampleNotes: z.array(z.string().max(80)).min(1).max(8),
  txCount: z.number().finite().min(0).max(100_000).optional().default(0),
  totalYuan: z.number().finite().min(0).max(100_000_000).optional().default(0),
});

const rawRemoveSchema = z.object({
  categoryName: z.string().min(1).max(40),
  reason: z.string().max(120),
  mergeTargetName: z.string().max(40).nullable().optional(),
});

const rawResponseSchema = z.object({
  additions: z.array(rawAddSchema).max(12).optional().default([]),
  removals: z.array(rawRemoveSchema).max(12).optional().default([]),
});

export function buildCategorySuggestionsSystemPrompt(): string {
  return [
    '你是个人记账应用的分类整理顾问。输入是近 90 天的脱敏备注聚类（只有备注短语、笔数、金额汇总、当前分类，不含日期/账户/项目/交易 ID）以及现有未归档分类树及近 180 天使用次数。',
    '任务：给出高信噪比、克制的分类优化建议。如果没有明显需要调整的地方，返回空数组。',
    '规则：',
    '1. additions（0~3 项）：当备注中多次出现同一类消费/收入但只能塞进笼统分类（如“其他”“餐饮”“购物”）时，建议新增分类。name 长度 2~8 字，不要与现有活跃分类重名；type 为 expense 或 income；parentCategoryName 必须是同类型的现有顶级分类名或 null；reason 不超过 45 字，必须引用真实备注例子与笔数；sampleNotes 1~4 条来自输入的备注；txCount/totalYuan 汇总相关笔数与金额。',
    '2. removals（0~3 项）：从现有活跃、无子分类、非兜底（不能是“其他”“其他支出”“其他收入”“补记漏记”）的分类中，挑出近 180 天几乎不用或明显冗余的分类。categoryName 必须精确匹配现有分类名；reason 不超过 45 字；mergeTargetName 可选，必须是同类型现有分类名或 null。',
    '3. icon 只能从以下白名单选择最贴切的 key：' + VALID_ICON_NAMES.join(', '),
    '4. 严格只输出 JSON 对象：{"additions":[{"name":"咖啡","type":"expense","parentCategoryName":"餐饮","icon":"coffee","reason":"近90天有8笔瑞幸/星巴克备注，适合单独统计","sampleNotes":["瑞幸","星巴克"],"txCount":8,"totalYuan":196}],"removals":[{"categoryName":"宠物","reason":"近180天无记录，可归档精简列表","mergeTargetName":null}]}',
    '不要输出任何解释文字、markdown 代码块或多余字段。',
  ].join('\n');
}

export function buildCategorySuggestionsRequest(
  snapshot: CategorySuggestSnapshot,
  model: string,
): ChatCompletionRequest {
  const payload = JSON.stringify({
    periodDays: SUGGESTION_PERIOD_DAYS,
    removalWindowDays: REMOVAL_WINDOW_DAYS,
    recentTxCount: snapshot.recentTxCount,
    noteClusters: snapshot.noteClusters.slice(0, MAX_NOTE_CLUSTERS),
    categories: snapshot.categoryStats.map((stat) => ({
      name: stat.name,
      type: stat.type,
      parentName: stat.parentName,
      isPreset: stat.isPreset,
      childCount: stat.childCount,
      txCount180d: stat.txCount180d,
      totalTxCount: stat.totalTxCount,
    })),
  });
  if (payload.length > MAX_PAYLOAD_CHARS) {
    throw new ParseError('invalid_response', 'Category suggestion payload exceeds limit');
  }
  return {
    model,
    temperature: 0.2,
    max_tokens: 1024,
    response_format: { type: 'json_object' },
    thinking: { type: 'disabled' },
    messages: [
      { role: 'system', content: buildCategorySuggestionsSystemPrompt() },
      { role: 'user', content: payload },
    ],
  };
}

function clampText(text: string, maxLen: number): string {
  const cleaned = redactNoteForCategorySuggest(text).replace(/\s+/g, ' ').trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

export function resolveSafeIconName(rawIcon: string | undefined): IconName {
  const trimmed = (rawIcon ?? '').trim();
  return VALID_ICON_SET.has(trimmed) ? (trimmed as IconName) : 'tag';
}

/** 严格 Zod 解码 + 本地落地校验（防重名、防删父分类/兜底分类、校验图标与真实计数） */
export function decodeAndGroundCategorySuggestions(
  content: string,
  categoryStats: readonly CategoryUsageStat[],
  dismissedKeys: ReadonlySet<string> = new Set(),
): { additions: CategoryAddSuggestion[]; removals: CategoryRemoveSuggestion[] } {
  if (content.length > MAX_RESPONSE_CHARS) {
    throw new ParseError('invalid_response', 'Category suggestion response exceeds size limit');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new ParseError('invalid_response', 'Category suggestion response is not valid JSON');
  }
  const result = rawResponseSchema.safeParse(parsed);
  if (!result.success) {
    throw new ParseError('invalid_response', 'Category suggestion response does not match schema');
  }

  const activeNormalizedNames = new Set(
    categoryStats.map((s) => normalizeCategoryName(s.name)),
  );
  const topLevelByTypeAndName = new Map<string, CategoryUsageStat>();
  const statsByNormalizedName = new Map<string, CategoryUsageStat[]>();
  const statsByTypeAndName = new Map<string, CategoryUsageStat>();

  for (const stat of categoryStats) {
    const norm = normalizeCategoryName(stat.name);
    const list = statsByNormalizedName.get(norm) ?? [];
    list.push(stat);
    statsByNormalizedName.set(norm, list);
    statsByTypeAndName.set(`${stat.type}\0${norm}`, stat);
    if (stat.parentId === null) {
      topLevelByTypeAndName.set(`${stat.type}\0${norm}`, stat);
    }
  }

  const additions: CategoryAddSuggestion[] = [];
  const seenAddKeys = new Set<string>();
  for (const raw of result.data.additions) {
    if (additions.length >= MAX_ADD_SUGGESTIONS) break;
    const name = raw.name.replace(/\s+/g, ' ').trim();
    if (name.length < 2 || name.length > 8) continue;
    const norm = normalizeCategoryName(name);
    const key = addSuggestionKey(name);
    if (activeNormalizedNames.has(norm)) continue;
    if (dismissedKeys.has(key) || seenAddKeys.has(key)) continue;

    const parentNorm = raw.parentCategoryName
      ? normalizeCategoryName(raw.parentCategoryName)
      : '';
    const parentStat = parentNorm
      ? (topLevelByTypeAndName.get(`${raw.type}\0${parentNorm}`) ?? null)
      : null;

    const icon = resolveSafeIconName(raw.icon);
    const color =
      parentStat?.color ||
      SUGGESTION_COLOR_PALETTE[additions.length % SUGGESTION_COLOR_PALETTE.length]!;

    const sampleNotes: string[] = [];
    const seenSamples = new Set<string>();
    for (const s of raw.sampleNotes) {
      const clean = displayNoteSnippet(s);
      if (!clean || seenSamples.has(clean)) continue;
      seenSamples.add(clean);
      sampleNotes.push(clean);
      if (sampleNotes.length >= 4) break;
    }
    if (sampleNotes.length === 0) continue;

    const reason = clampText(raw.reason, MAX_REASON_CHARS);
    if (!reason) continue;

    seenAddKeys.add(key);
    additions.push({
      key,
      name,
      type: raw.type,
      parentCategoryId: parentStat?.id ?? null,
      parentCategoryName: parentStat?.name ?? null,
      icon,
      color,
      reason,
      sampleNotes,
      txCount: Math.max(0, Math.round(raw.txCount)),
      totalYuan: Math.max(0, Number(raw.totalYuan.toFixed(2))),
      source: 'ai',
    });
  }

  const removals: CategoryRemoveSuggestion[] = [];
  const seenRemoveIds = new Set<string>();
  for (const raw of result.data.removals) {
    if (removals.length >= MAX_REMOVE_SUGGESTIONS) break;
    const norm = normalizeCategoryName(raw.categoryName);
    const matches = statsByNormalizedName.get(norm) ?? [];
    if (matches.length !== 1) continue;
    const target = matches[0]!;
    if (target.childCount > 0) continue;
    if (isFallbackCategoryName(target.name)) continue;
    const key = removeSuggestionKey(target.id);
    if (dismissedKeys.has(key) || seenRemoveIds.has(target.id)) continue;

    let mergeTargetId: string | null = null;
    let mergeTargetName: string | null = null;
    if (raw.mergeTargetName) {
      const mergeNorm = normalizeCategoryName(raw.mergeTargetName);
      const mergeStat = statsByTypeAndName.get(`${target.type}\0${mergeNorm}`);
      if (mergeStat && mergeStat.id !== target.id) {
        mergeTargetId = mergeStat.id;
        mergeTargetName = mergeStat.name;
      }
    }

    const reason = clampText(raw.reason, MAX_REASON_CHARS);
    if (!reason) continue;

    seenRemoveIds.add(target.id);
    removals.push({
      key,
      categoryId: target.id,
      categoryName: target.name,
      type: target.type,
      parentCategoryName: target.parentName,
      icon: target.icon,
      color: target.color,
      reason,
      mergeTargetId,
      mergeTargetName,
      txCount180d: target.txCount180d,
      totalTxCount: target.totalTxCount,
      isPreset: target.isPreset,
      source: 'ai',
    });
  }

  return { additions, removals };
}

/** 合并 AI 移除建议与离线兜底移除建议，按 categoryId 去重并上限 3 条 */
export function mergeRemovalSuggestions(
  aiRemovals: readonly CategoryRemoveSuggestion[],
  offlineRemovals: readonly CategoryRemoveSuggestion[],
  maxItems = MAX_REMOVE_SUGGESTIONS,
): CategoryRemoveSuggestion[] {
  const merged: CategoryRemoveSuggestion[] = [];
  const seen = new Set<string>();
  for (const item of [...aiRemovals, ...offlineRemovals]) {
    if (seen.has(item.categoryId)) continue;
    seen.add(item.categoryId);
    merged.push(item);
    if (merged.length >= maxItems) break;
  }
  return merged;
}

/* ------------------------------ 本地 DB 快照与存储 ------------------------------ */

export async function buildLocalCategorySuggestSnapshot(
  today = dayjs().format('YYYY-MM-DD'),
): Promise<CategorySuggestSnapshot> {
  const activeCategories = await db
    .select()
    .from(categories)
    .where(eq(categories.archived, 0));
  const categoryById = new Map(activeCategories.map((c) => [c.id, c]));

  const since90d = dayjs(today).subtract(SUGGESTION_PERIOD_DAYS - 1, 'day').format('YYYY-MM-DD');
  const since180d = dayjs(today).subtract(REMOVAL_WINDOW_DAYS - 1, 'day').format('YYYY-MM-DD');

  const recentRows = await db
    .select({
      type: transactions.type,
      amountBaseCents: transactions.amountBaseCents,
      categoryId: transactions.categoryId,
      note: transactions.note,
    })
    .from(transactions)
    .where(
      and(
        inArray(transactions.type, ['expense', 'income']),
        gte(transactions.dateKey, since90d),
        lte(transactions.dateKey, today),
      ),
    );

  const countRows180d = await db
    .select({
      categoryId: transactions.categoryId,
      cnt: sql<number>`COUNT(*)`.mapWith(Number),
    })
    .from(transactions)
    .where(and(gte(transactions.dateKey, since180d), lte(transactions.dateKey, today)))
    .groupBy(transactions.categoryId);

  const countRowsAll = await db
    .select({
      categoryId: transactions.categoryId,
      cnt: sql<number>`COUNT(*)`.mapWith(Number),
    })
    .from(transactions)
    .groupBy(transactions.categoryId);

  const counts180d = new Map<string, number>();
  for (const row of countRows180d) {
    if (row.categoryId) counts180d.set(row.categoryId, Number(row.cnt ?? 0));
  }
  const countsAllTime = new Map<string, number>();
  let totalLedgerTxCount = 0;
  for (const row of countRowsAll) {
    const cnt = Number(row.cnt ?? 0);
    totalLedgerTxCount += cnt;
    if (row.categoryId) countsAllTime.set(row.categoryId, cnt);
  }

  const typedRecentRows: RawTxNoteRow[] = recentRows
    .filter((r): r is typeof r & { type: 'expense' | 'income' } => r.type === 'expense' || r.type === 'income')
    .map((r) => ({
      type: r.type,
      amountBaseCents: r.amountBaseCents,
      categoryId: r.categoryId,
      note: r.note,
    }));

  const noteClusters = aggregateNoteClusters(typedRecentRows, categoryById);
  const categoryStats = buildCategoryUsageStats(activeCategories, counts180d, countsAllTime);
  const dataSignature = computeCategorySuggestionSignature({
    noteClusters,
    categoryStats,
    recentTxCount: typedRecentRows.length,
  });

  return {
    noteClusters,
    categoryStats,
    recentTxCount: typedRecentRows.length,
    totalLedgerTxCount,
    dataSignature,
  };
}

export async function readDismissedSuggestionKeys(): Promise<Set<string>> {
  const raw = await getSetting<string[]>(CATEGORY_DISMISSED_SUGGESTIONS_KEY);
  if (!Array.isArray(raw)) return new Set();
  return new Set(raw.filter((item): item is string => typeof item === 'string'));
}

export async function dismissCategorySuggestion(key: string): Promise<void> {
  const raw = await getSetting<string[]>(CATEGORY_DISMISSED_SUGGESTIONS_KEY);
  const existing = Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === 'string' && item !== key)
    : [];
  existing.push(key);
  const capped = existing.slice(-MAX_DISMISSED_SUGGESTION_KEYS);
  await setSetting(CATEGORY_DISMISSED_SUGGESTIONS_KEY, capped);
}

export async function readStoredCategorySuggestions(): Promise<CategorySuggestionsStore | null> {
  const raw = await getSetting<CategorySuggestionsStore>(CATEGORY_AI_SUGGESTIONS_KEY);
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.additions) || !Array.isArray(raw.removals)) {
    return null;
  }
  return raw;
}

export async function saveCategorySuggestions(store: CategorySuggestionsStore): Promise<void> {
  await setSetting(CATEGORY_AI_SUGGESTIONS_KEY, store);
}

export async function removeSuggestionFromStore(key: string): Promise<void> {
  const stored = await readStoredCategorySuggestions();
  if (!stored) return;
  await saveCategorySuggestions({
    ...stored,
    additions: stored.additions.filter((item) => item.key !== key),
    removals: stored.removals.filter((item) => item.key !== key),
  });
}

export async function readCategorySuggestionsMeta(): Promise<CategorySuggestionsMeta> {
  const raw = await getSetting<Partial<CategorySuggestionsMeta>>(CATEGORY_AI_SUGGESTIONS_META_KEY);
  if (!raw || typeof raw !== 'object') return { ...EMPTY_META };
  return {
    lastAttemptAt: typeof raw.lastAttemptAt === 'number' ? raw.lastAttemptAt : null,
    lastSuccessAt: typeof raw.lastSuccessAt === 'number' ? raw.lastSuccessAt : null,
    lastFailureAt: typeof raw.lastFailureAt === 'number' ? raw.lastFailureAt : null,
  };
}

async function saveCategorySuggestionsMeta(meta: CategorySuggestionsMeta): Promise<void> {
  await setSetting(CATEGORY_AI_SUGGESTIONS_META_KEY, meta);
}

/**
 * 读取当前仍有效的分类建议（实时过滤已忽略、已创建同名分类、已归档或已变成父分类的条目）
 */
export async function loadActiveCategorySuggestions(): Promise<CategorySuggestionsStore | null> {
  const stored = await readStoredCategorySuggestions();
  if (!stored) return null;
  const [dismissed, activeCategories] = await Promise.all([
    readDismissedSuggestionKeys(),
    db.select().from(categories).where(eq(categories.archived, 0)),
  ]);

  const activeNames = new Set(activeCategories.map((c) => normalizeCategoryName(c.name)));
  const activeById = new Map(activeCategories.map((c) => [c.id, c]));
  const parentIdsWithChildren = new Set<string>();
  for (const cat of activeCategories) {
    if (cat.parentId && activeById.has(cat.parentId)) {
      parentIdsWithChildren.add(cat.parentId);
    }
  }

  const additions = stored.additions
    .filter(
      (item) =>
        !dismissed.has(item.key) && !activeNames.has(normalizeCategoryName(item.name)),
    )
    .map((item) => {
      if (!item.parentCategoryId) return item;
      const parent = activeById.get(item.parentCategoryId);
      if (parent && parent.type === item.type && parent.parentId === null) return item;
      return { ...item, parentCategoryId: null, parentCategoryName: null };
    });
  const removals = stored.removals.filter((item) => {
    if (dismissed.has(item.key)) return false;
    const cat = activeById.get(item.categoryId);
    if (!cat) return false;
    if (parentIdsWithChildren.has(cat.id)) return false;
    if (isFallbackCategoryName(cat.name)) return false;
    return true;
  });

  return { ...stored, additions, removals };
}

/* ------------------------------ 核心分析与调度 ------------------------------ */

export function isCategorySuggestAiConfigured(
  settings: DeepSeekSettings = CATEGORY_SUGGEST_SETTINGS,
): boolean {
  return settings.apiKey.trim().length > 0;
}

export type AnalyzeCategorySuggestionsOptions = {
  settings?: DeepSeekSettings;
  http?: typeof fetch;
  transport?: ChatCompletionTransport;
  signal?: AbortSignal;
  dismissedKeys?: ReadonlySet<string>;
  now?: number;
};

export type AnalyzeCategorySuggestionsOutput = {
  additions: CategoryAddSuggestion[];
  removals: CategoryRemoveSuggestion[];
  aiUsed: boolean;
  failed: boolean;
  failure?: ParseFailure | 'aborted';
};

/**
 * 执行一次脱敏分类建议分析。
 * - 无 API key 时跳过远程调用，仅产出离线「建议移除」；
 * - 远程失败时记录错误标记，并优雅合并离线「建议移除」；
 * - 每次真实远程调用显式以 source = 'category_suggest' 记账。
 */
export async function analyzeCategorySuggestions(
  snapshot: CategorySuggestSnapshot,
  options: AnalyzeCategorySuggestionsOptions = {},
): Promise<AnalyzeCategorySuggestionsOutput> {
  const dismissedKeys = options.dismissedKeys ?? new Set<string>();
  const offlineRemovals = detectOfflineRemovalCandidates(snapshot.categoryStats, {
    totalLedgerTxCount: snapshot.totalLedgerTxCount,
    dismissedKeys,
  });

  const settings = options.settings ?? CATEGORY_SUGGEST_SETTINGS;
  const configured = Boolean(options.transport) || isCategorySuggestAiConfigured(settings);
  if (!configured || snapshot.noteClusters.length === 0) {
    return {
      additions: [],
      removals: offlineRemovals,
      aiUsed: false,
      failed: false,
    };
  }

  const at = options.now ? new Date(options.now) : new Date();
  const transport =
    options.transport ??
    createDeepSeekTransport(settings, options.http ?? fetch, (model, usage) => {
      void recordLLMUsage('category_suggest', model, usage, at).catch((error) => {
        console.warn('[llm-usage] Failed to record category suggest usage', error);
      });
    });

  try {
    const content = completedModelContent(
      await transport(
        buildCategorySuggestionsRequest(snapshot, settings.model),
        options.signal,
      ),
    );
    const decoded = decodeAndGroundCategorySuggestions(
      content,
      snapshot.categoryStats,
      dismissedKeys,
    );
    return {
      additions: decoded.additions,
      removals: mergeRemovalSuggestions(decoded.removals, offlineRemovals),
      aiUsed: true,
      failed: false,
    };
  } catch (error) {
    const failure: AnalyzeCategorySuggestionsOutput['failure'] =
      error instanceof Error && error.name === 'AbortError'
        ? 'aborted'
        : error instanceof ParseError
          ? error.failure
          : 'network';
    return {
      additions: [],
      removals: offlineRemovals,
      aiUsed: false,
      failed: true,
      failure,
    };
  }
}

let inFlight: Promise<CategorySuggestionsRunResult> | null = null;

/** 测试用：重置内存互斥锁 */
export function resetCategorySuggestionsInFlight(): void {
  inFlight = null;
}

export type RunCategorySuggestionsOptions = {
  force?: boolean;
  now?: number;
  today?: string;
  settings?: DeepSeekSettings;
  http?: typeof fetch;
  transport?: ChatCompletionTransport;
  snapshot?: CategorySuggestSnapshot;
};

/** 决定自动触发是否应跳过（纯函数，便于单测） */
export function evaluateAutoSuggestionSchedule(params: {
  now: number;
  meta: CategorySuggestionsMeta;
  stored: CategorySuggestionsStore | null;
  recentTxCount?: number;
  nextSignature?: string;
}): 'run' | 'backoff' | 'throttled' | 'insufficient_data' | 'unchanged' {
  if (
    params.meta.lastFailureAt !== null &&
    params.now - params.meta.lastFailureAt < SUGGESTION_FAILURE_BACKOFF_MS
  ) {
    return 'backoff';
  }
  if (
    params.stored &&
    params.now - params.stored.generatedAt < AUTO_SUGGESTION_INTERVAL_MS
  ) {
    return 'throttled';
  }
  if (
    params.recentTxCount !== undefined &&
    params.recentTxCount < MIN_RECENT_TX_FOR_AUTO
  ) {
    return 'insufficient_data';
  }
  if (
    params.stored &&
    params.nextSignature !== undefined &&
    params.stored.dataSignature === params.nextSignature
  ) {
    return 'unchanged';
  }
  return 'run';
}

function noticeForManualResult(output: AnalyzeCategorySuggestionsOutput): string | undefined {
  if (output.failed) {
    return output.removals.length > 0
      ? '云端分析暂不可用，已先为你完成本地闲置分类体检。'
      : '云端分析暂不可用，请稍后重试。';
  }
  if (!output.aiUsed) {
    return output.removals.length > 0
      ? '当前未启用智能服务，已为你完成本地闲置分类体检。'
      : '当前未启用智能服务，且暂未发现需要精简的闲置分类。';
  }
  if (output.additions.length === 0 && output.removals.length === 0) {
    return '近期分类结构很清晰，暂未发现需要调整的项目。';
  }
  return undefined;
}

/**
 * 执行分类建议检查：
 * - 默认（force=false）受 14 天周期、24h 失败退避、近 90 天 ≥20 笔、数据指纹变化四重节流；
 * - 手动触发（force=true）跳过上述节流，仅保留单飞互斥；
 * - 任何失败绝不抛错、绝不抹掉旧的有效「建议新增」。
 */
export async function runCategorySuggestionsIfNeeded(
  options: RunCategorySuggestionsOptions = {},
): Promise<CategorySuggestionsRunResult> {
  const force = Boolean(options.force);
  if (inFlight) {
    if (force) return inFlight;
    return {
      ran: false,
      updated: false,
      aiUsed: false,
      offlineOnly: false,
      failed: false,
      skippedReason: 'in_flight',
      store: null,
    };
  }

  const task = (async (): Promise<CategorySuggestionsRunResult> => {
    const now = options.now ?? Date.now();
    const [stored, meta, dismissed] = await Promise.all([
      readStoredCategorySuggestions(),
      readCategorySuggestionsMeta(),
      readDismissedSuggestionKeys(),
    ]);

    if (!force) {
      const preCheck = evaluateAutoSuggestionSchedule({ now, meta, stored });
      if (preCheck !== 'run') {
        return {
          ran: false,
          updated: false,
          aiUsed: false,
          offlineOnly: false,
          failed: false,
          skippedReason: preCheck,
          store: stored,
        };
      }
    }

    const snapshot =
      options.snapshot ?? (await buildLocalCategorySuggestSnapshot(options.today));

    if (!force) {
      const check = evaluateAutoSuggestionSchedule({
        now,
        meta,
        stored,
        recentTxCount: snapshot.recentTxCount,
        nextSignature: snapshot.dataSignature,
      });
      if (check !== 'run') {
        return {
          ran: false,
          updated: false,
          aiUsed: false,
          offlineOnly: false,
          failed: false,
          skippedReason: check,
          store: stored,
        };
      }
    }

    const output = await analyzeCategorySuggestions(snapshot, {
      settings: options.settings,
      http: options.http,
      transport: options.transport,
      dismissedKeys: dismissed,
      now,
    });

    const offlineOnly = !output.aiUsed;
    if (output.failed) {
      await saveCategorySuggestionsMeta({
        ...meta,
        lastAttemptAt: now,
        lastFailureAt: now,
      });
      const nextStore: CategorySuggestionsStore = {
        generatedAt: stored?.generatedAt ?? now,
        dataSignature: stored?.dataSignature ?? snapshot.dataSignature,
        periodDays: SUGGESTION_PERIOD_DAYS,
        additions: stored?.additions ?? [],
        removals: output.removals.length > 0 ? output.removals : (stored?.removals ?? []),
      };
      const updated = output.removals.length > 0;
      if (updated) {
        await saveCategorySuggestions(nextStore);
      }
      return {
        ran: true,
        updated,
        aiUsed: false,
        offlineOnly: true,
        failed: true,
        notice: force ? noticeForManualResult(output) : undefined,
        store: nextStore,
      };
    }

    const nextStore: CategorySuggestionsStore = {
      generatedAt: now,
      dataSignature: snapshot.dataSignature,
      periodDays: SUGGESTION_PERIOD_DAYS,
      additions: output.additions,
      removals: output.removals,
    };
    await Promise.all([
      saveCategorySuggestions(nextStore),
      saveCategorySuggestionsMeta({
        lastAttemptAt: now,
        lastSuccessAt: now,
        lastFailureAt: null,
      }),
    ]);

    return {
      ran: true,
      updated: true,
      aiUsed: output.aiUsed,
      offlineOnly,
      failed: false,
      notice: force ? noticeForManualResult(output) : undefined,
      store: nextStore,
    };
  })();

  inFlight = task;
  try {
    return await task;
  } finally {
    inFlight = null;
  }
}

export function refreshCategorySuggestionsNow(
  options: Omit<RunCategorySuggestionsOptions, 'force'> = {},
): Promise<CategorySuggestionsRunResult> {
  return runCategorySuggestionsIfNeeded({ ...options, force: true });
}
