import { z } from 'zod';
import { CATEGORY_ICON_KEYS } from '@/lib/iconResolvers';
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
import {
  clusterFingerprint,
  clusterTransactionExpenseBaseCents,
  dateKeyToDayNumber,
  dayNumberToDateKey,
  detectProjectClusters,
  readDismissedClusterFingerprints,
  type ClusterTransaction,
  type ProjectCluster,
  type ProjectClusterSignal,
} from './clustering';
import { listClusterableTransactions } from './repository';

/**
 * 疑似项目的可选语义增强：把确定性命中窗口的交易摘要脱敏后交给模型，
 * 过滤无关日常噪音、命名并调整窗口。缺 key / 离线 / 任何失败都静默回退到确定性命名。
 *
 * 出站负载只有 { i, dayOffset, amountYuan, currency, category, note }：
 * 绝不含 txId、dateKey、accountName 或原始备注（长数字/手机号会先脱敏）。
 */

export const PROJECT_CLUSTER_SETTINGS: DeepSeekSettings = {
  ...DEEPSEEK_SETTINGS,
  timeoutMs: 30_000,
};
export const MAX_CLUSTER_AI_ITEMS = 40;
export const PROJECT_CLUSTER_AI_MAX_CLUSTERS = 8;
const MAX_RESPONSE_CHARS = 32_768;
const MAX_PAYLOAD_CHARS = 12_000;
const MAX_NOTE_PAYLOAD_CHARS = 120;

const CHINA_MOBILE_RE = /(?<!\d)(?:\+?86[-\s]?)?1[3-9]\d[-\s]?\d{4}[-\s]?\d{4}(?!\d)/g;
const LANDLINE_RE = /(?<!\d)0\d{2,3}[-\s]\d{7,8}(?!\d)/g;
const SPACED_LONG_NUMBER_RE = /(?<!\d)\d{4}(?:[-\s]\d{4}){2,}(?:[-\s]\d{1,4})?(?!\d)/g;
const LONG_DIGIT_RUN_RE = /(?<!\d)\d{10,}(?!\d)/g;
const MULTI_SPACE_RE = /\s{2,}/g;

const CLUSTER_COLOR_PALETTE = [
  '#3B82F6',
  '#F97316',
  '#8B5CF6',
  '#EC4899',
  '#10B981',
  '#F59E0B',
  '#06B6D4',
  '#EF4444',
] as const;

/** 脱敏备注：移除手机号、固话、长卡号/订单号（≥10 位数字），限制长度。 */
export function redactNoteForClusterAi(note: string | null | undefined): string {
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

/** 出站单项负载（仅 6 个字段） */
export type RedactedClusterItem = {
  i: number;
  dayOffset: number;
  amountYuan: number;
  currency: string;
  category: string;
  note: string;
};

export type ClusterPayloadEntry = {
  item: RedactedClusterItem;
  tx: ClusterTransaction;
};

/** 构造脱敏摘要（最多 40 笔）；返回项与交易仍保持内部映射，便于把 includedIndices 还原成交易 id。 */
export function buildClusterPayloadEntries(
  cluster: ProjectCluster,
  maxItems = MAX_CLUSTER_AI_ITEMS,
): ClusterPayloadEntry[] {
  const startDay = dateKeyToDayNumber(cluster.startDateKey);
  const limit = Math.max(1, Math.min(maxItems, cluster.transactions.length));
  const entries: ClusterPayloadEntry[] = [];
  for (let i = 0; i < limit; i++) {
    const tx = cluster.transactions[i]!;
    const day = dateKeyToDayNumber(tx.dateKey);
    const dayOffset = startDay !== null && day !== null ? Math.max(0, day - startDay) : 0;
    const category = tx.categoryName
      ? tx.parentCategoryName
        ? `${tx.parentCategoryName}›${tx.categoryName}`
        : tx.categoryName
      : '';
    entries.push({
      item: {
        i,
        dayOffset,
        amountYuan: Number((tx.amountBaseCents / 100).toFixed(2)),
        currency: (tx.currency || 'CNY').trim().toUpperCase(),
        category,
        note: redactNoteForClusterAi(tx.note),
      },
      tx,
    });
  }
  return entries;
}

export function buildRedactedClusterPayload(
  cluster: ProjectCluster,
  maxItems = MAX_CLUSTER_AI_ITEMS,
): RedactedClusterItem[] {
  return buildClusterPayloadEntries(cluster, maxItems).map((entry) => entry.item);
}

export function buildProjectClusterSystemPrompt(): string {
  return [
    '你是个人记账的项目归集助手。输入是同一时间窗内的交易摘要（已脱敏：只有相对天数、金额、币种、分类与备注，没有交易 ID、精确日期或账户）。',
    '任务：判断这些交易是否构成一个项目/专题/行程；剔除与主题无关的日常消费（如餐饮、通勤、日常购物），把属于同一主题的交易归到 cluster。',
    '可以调整窗口（startDayOffset/endDayOffset 相对输入起始日，0 表示第一天，范围 0 到 windowDays-1），但 includedIndices 只能引用 items 里的 i。',
    '若整段交易都不构成专题，或你剔除了全部交易，返回 {"clusters":[]}。',
    '只输出 JSON 对象，格式严格为：{"clusters":[{"name":"项目名（不超过12字）","icon":"图标 key","color":"#RRGGBB","startDayOffset":0,"endDayOffset":6,"includedIndices":[0,1,2],"confidence":0.85,"summary":"一句话说明（不超过60字）"}]}',
    `icon 从以下列表中选择最贴切的：${CATEGORY_ICON_KEYS.join(', ')}`,
    'confidence 为 0 到 1 的小数；name 不要使用引号或方括号；不要输出任何解释性文字。',
  ].join('\n');
}

export function buildProjectClusterRequest(
  cluster: ProjectCluster,
  entries: readonly ClusterPayloadEntry[],
  model: string,
): ChatCompletionRequest {
  const payload = JSON.stringify({
    windowDays: cluster.endDayOffset + 1,
    seedName: cluster.name,
    currency: cluster.currency,
    items: entries.map((entry) => entry.item),
  });
  if (payload.length > MAX_PAYLOAD_CHARS) {
    throw new ParseError('invalid_response', 'Cluster payload exceeds the request contract limit');
  }
  return {
    model,
    temperature: 0.2,
    max_tokens: 1024,
    response_format: { type: 'json_object' },
    thinking: { type: 'disabled' },
    messages: [
      { role: 'system', content: buildProjectClusterSystemPrompt() },
      { role: 'user', content: payload },
    ],
  };
}

const rawAiClusterSchema = z.object({
  name: z.string().min(1).max(80),
  icon: z.string().max(60).optional().default('briefcase'),
  color: z.string().max(20).optional().default(''),
  startDayOffset: z.number().finite().min(0).max(400).optional().default(0),
  endDayOffset: z.number().finite().min(0).max(400).optional().default(0),
  includedIndices: z.array(z.number().int().min(0)).min(1).max(MAX_CLUSTER_AI_ITEMS * 2),
  confidence: z.number().finite().min(0).max(1).optional().default(0.7),
  summary: z.string().max(300).optional().default(''),
});

const rawAiClusterResponseSchema = z.object({
  clusters: z.array(rawAiClusterSchema).max(12),
});

export type ProjectClusterAiCluster = {
  name: string;
  icon: string;
  color: string;
  startDayOffset: number;
  endDayOffset: number;
  includedIndices: number[];
  confidence: number;
  summary: string;
};

export type ProjectClusterAiResponse = {
  clusters: ProjectClusterAiCluster[];
};

const ICON_KEY_SET = new Set<string>(CATEGORY_ICON_KEYS);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function normalizeAiCluster(
  raw: z.infer<typeof rawAiClusterSchema>,
  index: number,
): ProjectClusterAiCluster {
  const name = raw.name.trim().slice(0, 24) || '专题';
  const icon = ICON_KEY_SET.has(raw.icon.trim()) ? raw.icon.trim() : 'briefcase';
  const color = HEX_COLOR_RE.test(raw.color.trim())
    ? raw.color.trim().toUpperCase()
    : CLUSTER_COLOR_PALETTE[index % CLUSTER_COLOR_PALETTE.length]!;
  const start = Math.max(0, Math.round(raw.startDayOffset));
  const end = Math.max(start, Math.round(raw.endDayOffset));
  const seen = new Set<number>();
  const includedIndices: number[] = [];
  for (const value of raw.includedIndices) {
    if (seen.has(value)) continue;
    seen.add(value);
    includedIndices.push(value);
  }
  return {
    name,
    icon,
    color,
    startDayOffset: start,
    endDayOffset: end,
    includedIndices,
    confidence: Math.max(0, Math.min(1, raw.confidence)),
    summary: raw.summary.trim().slice(0, 120),
  };
}

/** 严格 Zod 解码模型返回；任何格式错误都抛 ParseError('invalid_response')。 */
export function decodeProjectClusterResponse(content: string): ProjectClusterAiResponse {
  if (content.length > MAX_RESPONSE_CHARS) {
    throw new ParseError('invalid_response', 'Cluster response exceeds size limit');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new ParseError('invalid_response', 'Cluster response is not valid JSON');
  }
  const result = rawAiClusterResponseSchema.safeParse(parsed);
  if (!result.success) {
    throw new ParseError('invalid_response', 'Cluster response does not match schema');
  }
  return {
    clusters: result.data.clusters.map((raw, index) => normalizeAiCluster(raw, index)),
  };
}

export function createProjectClusterClassifier(
  transport: ChatCompletionTransport,
  model: string,
) {
  return async function classifyCluster(
    cluster: ProjectCluster,
    options: { signal?: AbortSignal } = {},
  ): Promise<ProjectClusterAiResponse['clusters']> {
    const entries = buildClusterPayloadEntries(cluster);
    if (entries.length === 0) return [];
    const content = completedModelContent(
      await transport(buildProjectClusterRequest(cluster, entries, model), options.signal),
    );
    return decodeProjectClusterResponse(content).clusters;
  };
}

export type ProjectClusterSuggestion = {
  fingerprint: string;
  name: string;
  icon: string;
  color: string;
  startDateKey: string;
  endDateKey: string;
  startDayOffset: number;
  endDayOffset: number;
  transactionIds: string[];
  transactions: ClusterTransaction[];
  txCount: number;
  expenseBaseCents: number;
  confidence: number;
  summary: string;
  source: 'ai' | 'deterministic';
  currency: string | null;
  signals: ProjectClusterSignal[];
};

const SIGNAL_SUMMARY: Readonly<Record<ProjectClusterSignal, string>> = {
  foreign_currency: '同币种连续消费',
  travel_event: '出行/专题关键词',
  note_entity: '备注多次出现同一实体词',
};

/** 无 AI / 离线 / 失败时的确定性候选 */
export function deterministicClusterSuggestion(cluster: ProjectCluster): ProjectClusterSuggestion {
  return {
    fingerprint: cluster.fingerprint,
    name: cluster.name,
    icon: cluster.icon,
    color: cluster.color,
    startDateKey: cluster.startDateKey,
    endDateKey: cluster.endDateKey,
    startDayOffset: cluster.startDayOffset,
    endDayOffset: cluster.endDayOffset,
    transactionIds: cluster.transactionIds,
    transactions: cluster.transactions,
    txCount: cluster.txCount,
    expenseBaseCents: cluster.expenseBaseCents,
    confidence: 0.6,
    summary: `本地规则发现：${SIGNAL_SUMMARY[cluster.signal]}`,
    source: 'deterministic',
    currency: cluster.currency,
    signals: cluster.signals,
  };
}

function suggestionFromAi(
  cluster: ProjectCluster,
  entries: readonly ClusterPayloadEntry[],
  aiCluster: ProjectClusterAiCluster,
): ProjectClusterSuggestion | null {
  const byIndex = new Map(entries.map((entry) => [entry.item.i, entry]));
  const picked: ClusterTransaction[] = [];
  const seen = new Set<string>();
  for (const index of aiCluster.includedIndices) {
    const entry = byIndex.get(index);
    if (!entry || seen.has(entry.tx.id)) continue;
    seen.add(entry.tx.id);
    picked.push(entry.tx);
  }
  if (picked.length === 0) return null;
  picked.sort(
    (left, right) => left.dateKey.localeCompare(right.dateKey) || left.id.localeCompare(right.id),
  );
  const baseDay = dateKeyToDayNumber(cluster.startDateKey);
  if (baseDay === null) return null;
  let startDay = baseDay + Math.max(0, Math.round(aiCluster.startDayOffset));
  let endDay = baseDay + Math.max(0, Math.round(aiCluster.endDayOffset));
  if (endDay < startDay) [startDay, endDay] = [endDay, startDay];
  for (const tx of picked) {
    const day = dateKeyToDayNumber(tx.dateKey);
    if (day === null) continue;
    if (day < startDay) startDay = day;
    if (day > endDay) endDay = day;
  }
  const transactionIds = picked.map((tx) => tx.id);
  return {
    fingerprint: clusterFingerprint(transactionIds),
    name: aiCluster.name,
    icon: aiCluster.icon,
    color: aiCluster.color,
    startDateKey: dayNumberToDateKey(startDay),
    endDateKey: dayNumberToDateKey(endDay),
    startDayOffset: startDay - baseDay,
    endDayOffset: endDay - baseDay,
    transactionIds,
    transactions: picked,
    txCount: picked.length,
    expenseBaseCents: picked.reduce(
      (sum, tx) => sum + clusterTransactionExpenseBaseCents(tx),
      0,
    ),
    confidence: aiCluster.confidence,
    summary: aiCluster.summary || `智能归集：${SIGNAL_SUMMARY[cluster.signal]}`,
    source: 'ai',
    currency: cluster.currency,
    signals: cluster.signals,
  };
}

export function isProjectClusterAiConfigured(
  settings: DeepSeekSettings = PROJECT_CLUSTER_SETTINGS,
): boolean {
  return settings.apiKey.trim().length > 0;
}

export type RefineProjectClustersOptions = {
  settings?: DeepSeekSettings;
  http?: typeof fetch;
  /** 测试注入：完整请求 → 响应对象（绕过 DeepSeek transport） */
  transport?: ChatCompletionTransport;
  signal?: AbortSignal;
  maxClusters?: number;
};

export type RefineProjectClustersResult = {
  suggestions: ProjectClusterSuggestion[];
  aiUsed: boolean;
  /** 调用失败（已回退确定性候选） */
  failed: boolean;
  failure?: ParseFailure | 'aborted';
};

/**
 * 对本地候选做可选语义增强。缺 key 时直接返回确定性候选（不算失败）；
 * 网络/解析失败时逐条回退确定性候选，绝不抛错。
 * 每次真实调用通过 recordLLMUsage('project_cluster', ...) 单独计费。
 */
export async function refineProjectClusters(
  clusters: readonly ProjectCluster[],
  options: RefineProjectClustersOptions = {},
): Promise<RefineProjectClustersResult> {
  if (clusters.length === 0) {
    return { suggestions: [], aiUsed: false, failed: false };
  }
  const settings = options.settings ?? PROJECT_CLUSTER_SETTINGS;
  const configured = Boolean(options.transport) || isProjectClusterAiConfigured(settings);
  if (!configured) {
    return {
      suggestions: clusters.map(deterministicClusterSuggestion),
      aiUsed: false,
      failed: false,
    };
  }

  const suggestions: ProjectClusterSuggestion[] = [];
  const limit = Math.max(
    1,
    Math.min(clusters.length, options.maxClusters ?? PROJECT_CLUSTER_AI_MAX_CLUSTERS),
  );
  let aiUsed = false;
  let failed = false;
  let failure: RefineProjectClustersResult['failure'];

  for (let index = 0; index < clusters.length; index++) {
    const cluster = clusters[index]!;
    if (options.signal?.aborted) {
      failed = true;
      failure = 'aborted';
      suggestions.push(...clusters.slice(index).map(deterministicClusterSuggestion));
      break;
    }
    if (index >= limit) {
      suggestions.push(deterministicClusterSuggestion(cluster));
      continue;
    }
    const entries = buildClusterPayloadEntries(cluster);
    const at = new Date();
    const transport =
      options.transport ??
      createDeepSeekTransport(settings, options.http ?? fetch, (model, usage) => {
        void recordLLMUsage('project_cluster', model, usage, at).catch((error) => {
          console.warn('[llm-usage] Failed to record project cluster usage', error);
        });
      });
    try {
      const content = completedModelContent(
        await transport(buildProjectClusterRequest(cluster, entries, settings.model), options.signal),
      );
      const decoded = decodeProjectClusterResponse(content);
      aiUsed = true;
      for (const aiCluster of decoded.clusters) {
        const suggestion = suggestionFromAi(cluster, entries, aiCluster);
        if (suggestion) suggestions.push(suggestion);
      }
      // AI 返回空数组表示窗口内全是噪音：不展示该候选。
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        failed = true;
        failure = 'aborted';
      } else {
        failed = true;
        failure = error instanceof ParseError ? error.failure : 'network';
      }
      suggestions.push(deterministicClusterSuggestion(cluster));
    }
  }

  // AI 合并多个候选时可能产出相同交易集合：按指纹去重，优先保留 AI 结果/更高置信度。
  const deduped = new Map<string, ProjectClusterSuggestion>();
  for (const suggestion of suggestions) {
    const existing = deduped.get(suggestion.fingerprint);
    if (
      !existing ||
      (existing.source !== 'ai' && suggestion.source === 'ai') ||
      (existing.source === suggestion.source && suggestion.confidence > existing.confidence)
    ) {
      deduped.set(suggestion.fingerprint, suggestion);
    }
  }
  return { suggestions: [...deduped.values()], aiUsed, failed, failure };
}

export type DiscoverProjectClustersOptions = {
  transactions?: readonly ClusterTransaction[];
  today?: string;
  dismissed?: readonly string[];
  refine?: RefineProjectClustersOptions;
};

/** 本地发现 + 可选语义增强的一站式入口（供 Hub 查询与单测使用） */
export async function discoverProjectClusters(
  options: DiscoverProjectClustersOptions = {},
): Promise<RefineProjectClustersResult> {
  const transactions =
    options.transactions ??
    (await listClusterableTransactions({ today: options.today }));
  const dismissed = options.dismissed ?? (await readDismissedClusterFingerprints());
  const local = detectProjectClusters(transactions, {
    today: options.today,
    dismissedFingerprints: dismissed,
  });
  return refineProjectClusters(local, options.refine);
}
