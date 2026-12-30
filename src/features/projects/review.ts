import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db/client';
import { projectReports } from '@/db/schema';
import {
  completedModelContent,
  ParseError,
  type ChatCompletionRequest,
  type ChatCompletionTransport,
} from '@/features/llm/chat';
import { recordLLMUsage } from '@/features/llm-usage/repository';
import { costMicros, type TokenUsage } from '@/features/llm-usage/pricing';
import {
  createDeepSeekTransport,
  DEEPSEEK_SETTINGS,
  type DeepSeekSettings,
} from '@/features/transactions/natural-language/deepseek';
import { newId } from '@/lib/id';
import { dateKeyToDayNumber } from './clustering';
import { getProjectDetailStats, type ProjectDetailStats } from './repository';

/**
 * 项目 AI 复盘（显式计费动作，按项目各存一份）。
 *
 * 出站快照只包含脱敏聚合：周期天数、总额、日均、预算差异、分类占比、币种构成、
 * 每日支出曲线与金额最高的若干笔支出（以 Day N 相对天数表示）。绝不包含账户名、
 * 备注原文、精确日期或项目名称。
 */

export const PROJECT_REVIEW_ANALYSIS_VERSION = 1;

export const PROJECT_REVIEW_SETTINGS: DeepSeekSettings = {
  ...DEEPSEEK_SETTINGS,
  timeoutMs: 45_000,
};

const MAX_RESPONSE_CHARS = 32_768;
const MAX_PAYLOAD_CHARS = 12_000;
const MAX_SNAPSHOT_CATEGORIES = 8;
const MAX_SNAPSHOT_CURRENCIES = 8;
const MAX_SNAPSHOT_DAILY_POINTS = 60;
const MAX_SNAPSHOT_TOP_EXPENSES = 6;

const centsSchema = z.number().int().nonnegative();
const shareSchema = z.number().min(0).max(100);

export const projectReviewSnapshotSchema = z.object({
  durationDays: z.number().int().positive(),
  txCount: z.number().int().nonnegative(),
  totals: z.object({
    expenseCents: centsSchema,
    incomeCents: centsSchema,
    dailyAverageCents: centsSchema,
    largestExpenseCents: centsSchema,
    activeDays: z.number().int().nonnegative(),
  }),
  budget: z
    .object({
      budgetCents: centsSchema,
      /** 实际支出 − 预算；正数表示超支 */
      varianceCents: z.number().int(),
      variancePct: z.number().nullable(),
      usedPct: z.number().nonnegative(),
    })
    .nullable(),
  categories: z.array(
    z.object({
      name: z.string().min(1),
      totalCents: centsSchema,
      pct: shareSchema,
    }),
  ),
  currencies: z.array(
    z.object({
      currency: z.string().min(1),
      totalCents: centsSchema,
      pct: shareSchema,
    }),
  ),
  dailySpend: z.array(
    z.object({
      /** Day N（1 起） */
      day: z.number().int().positive(),
      expenseCents: centsSchema,
    }),
  ),
  topExpenses: z.array(
    z.object({
      categoryName: z.string().min(1),
      amountCents: centsSchema,
      dayOffset: z.number().int().nonnegative(),
    }),
  ),
});

export type ProjectReviewSnapshot = z.infer<typeof projectReviewSnapshotSchema>;

export const projectReviewAnalysisSchema = z
  .object({
    headline: z.string().trim().min(1).max(40),
    verdict: z.string().trim().min(1).max(160),
    costStructureHighlight: z.string().trim().min(1).max(160),
    biggestSurprise: z.string().trim().min(1).max(160),
    lessonsForNextTime: z.array(z.string().trim().min(1).max(120)).min(1).max(5),
  })
  .strict();

export type ProjectReviewAnalysis = z.infer<typeof projectReviewAnalysisSchema>;

function sharePct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function compressDailySpend(
  series: ProjectDetailStats['dailySeries'],
): ProjectReviewSnapshot['dailySpend'] {
  if (series.length === 0) return [];
  if (series.length <= MAX_SNAPSHOT_DAILY_POINTS) {
    return series.map((point) => ({
      day: point.dayOffset + 1,
      expenseCents: point.expenseCents,
    }));
  }
  const bucketSize = Math.ceil(series.length / MAX_SNAPSHOT_DAILY_POINTS);
  const buckets: ProjectReviewSnapshot['dailySpend'] = [];
  for (let start = 0; start < series.length; start += bucketSize) {
    const chunk = series.slice(start, start + bucketSize);
    buckets.push({
      day: chunk[0]!.dayOffset + 1,
      expenseCents: chunk.reduce((sum, point) => sum + point.expenseCents, 0),
    });
  }
  return buckets;
}

/** 从本地聚合结果构造脱敏快照（无备注、无账户名、无精确日期）。 */
export function buildProjectReviewSnapshot(stats: ProjectDetailStats): ProjectReviewSnapshot {
  const budgetCents =
    stats.project.budgetCents != null && stats.project.budgetCents > 0
      ? stats.project.budgetCents
      : null;
  const budget =
    budgetCents === null
      ? null
      : {
          budgetCents,
          varianceCents: stats.expenseBaseCents - budgetCents,
          variancePct: Math.round(((stats.expenseBaseCents - budgetCents) / budgetCents) * 1000) / 10,
          usedPct: Math.round((stats.expenseBaseCents / budgetCents) * 1000) / 10,
        };
  const largestExpenseCents = stats.topExpenses.reduce(
    (max, item) => Math.max(max, item.amountBaseCents),
    0,
  );
  const activeDays = stats.dailySeries.filter((point) => point.expenseCents > 0).length;
  const startDay = dateKeyToDayNumber(stats.startDateKey ?? undefined);

  return projectReviewSnapshotSchema.parse({
    durationDays: Math.max(1, stats.durationDays),
    txCount: stats.txCount,
    totals: {
      expenseCents: stats.expenseBaseCents,
      incomeCents: stats.incomeBaseCents,
      dailyAverageCents: stats.dailyAverageCents,
      largestExpenseCents,
      activeDays,
    },
    budget,
    categories: stats.categories.slice(0, MAX_SNAPSHOT_CATEGORIES).map((category) => ({
      name: category.name,
      totalCents: category.totalCents,
      pct: category.pct,
    })),
    currencies: stats.currencies.slice(0, MAX_SNAPSHOT_CURRENCIES).map((row) => ({
      currency: row.currency,
      totalCents: row.totalCents,
      pct: sharePct(row.totalCents, stats.expenseBaseCents),
    })),
    dailySpend: compressDailySpend(stats.dailySeries),
    topExpenses: stats.topExpenses.slice(0, MAX_SNAPSHOT_TOP_EXPENSES).map((item) => {
      const day = dateKeyToDayNumber(item.dateKey);
      const dayOffset = startDay !== null && day !== null ? Math.max(0, day - startDay) : 0;
      return {
        categoryName: item.categoryName,
        amountCents: item.amountBaseCents,
        dayOffset,
      };
    }),
  });
}

export const PROJECT_REVIEW_SYSTEM_PROMPT = [
  '你是个人记账的项目复盘助手。输入是脱敏后的项目聚合快照：只有周期天数、总额、日均、预算差异、分类占比、币种构成、每日支出曲线，以及金额最高的若干笔支出（日期用 Day N 表示相对天，没有账户名、备注原文和精确日期）。',
  '请基于快照中的数字，用简洁、具体、可执行的中文给出复盘；不要编造快照里没有的交易细节，不要提及模型或服务商名称。',
  '只输出一个 JSON 对象，字段严格为：',
  '{"headline":"一句话结论（不超过 24 字）","verdict":"总体评价（不超过 80 字）","costStructureHighlight":"成本结构上最值得注意的一点（不超过 80 字）","biggestSurprise":"最出乎意料的发现（不超过 80 字）","lessonsForNextTime":["下次可改进的做法，1–4 条，每条不超过 60 字"]}',
  '不要输出 Markdown、代码块或额外字段。',
].join('\n');

export function buildProjectReviewRequest(
  snapshot: ProjectReviewSnapshot,
  model: string,
): ChatCompletionRequest {
  const payload = JSON.stringify(snapshot);
  if (payload.length > MAX_PAYLOAD_CHARS) {
    throw new Error('Project review payload exceeds the request contract limit');
  }
  return {
    model,
    temperature: 0.3,
    max_tokens: 1024,
    response_format: { type: 'json_object' },
    thinking: { type: 'disabled' },
    messages: [
      { role: 'system', content: PROJECT_REVIEW_SYSTEM_PROMPT },
      { role: 'user', content: payload },
    ],
  };
}

export function decodeProjectReviewAnalysis(content: string): ProjectReviewAnalysis {
  if (content.length > MAX_RESPONSE_CHARS) {
    throw new ParseError('invalid_response', 'Model response exceeds the project review contract limit');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new ParseError('invalid_response', 'Model response is not valid JSON');
  }
  const result = projectReviewAnalysisSchema.safeParse(parsed);
  if (!result.success) {
    throw new ParseError('invalid_response', 'Model response does not match the project review contract');
  }
  return result.data;
}

export function createProjectReviewAnalyzer(
  transport: ChatCompletionTransport,
  model: string,
) {
  return async function analyzeProjectReview(
    snapshot: ProjectReviewSnapshot,
    options: { signal?: AbortSignal } = {},
  ): Promise<ProjectReviewAnalysis> {
    const content = completedModelContent(
      await transport(buildProjectReviewRequest(snapshot, model), options.signal),
    );
    return decodeProjectReviewAnalysis(content);
  };
}

export type StoredProjectReview = {
  projectId: string;
  snapshot: ProjectReviewSnapshot;
  analysis: ProjectReviewAnalysis;
  analysisVersion: number;
  model: string;
  costMicros: number;
  generatedAt: number;
};

/** Raised before any network call: an empty project has nothing to review. */
export class EmptyProjectError extends Error {
  constructor() {
    super('A project review needs at least one linked transaction');
    this.name = 'EmptyProjectError';
  }
}

export type GenerateProjectReviewOptions = {
  signal?: AbortSignal;
  settings?: DeepSeekSettings;
  http?: typeof fetch;
  /** 测试注入：完整请求 → 响应对象（绕过 DeepSeek transport，也不触发用量记录） */
  transport?: ChatCompletionTransport;
};

function parseJson(value: string): unknown | null {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** 读取已存档的复盘；缺失、契约版本过期或损坏时返回 null（调用方只展示本地快照）。 */
export async function getStoredProjectReview(projectId: string): Promise<StoredProjectReview | null> {
  const [row] = await db
    .select()
    .from(projectReports)
    .where(eq(projectReports.projectId, projectId))
    .limit(1);
  if (!row) return null;
  if (row.analysisVersion !== PROJECT_REVIEW_ANALYSIS_VERSION) return null;
  const snapshot = projectReviewSnapshotSchema.safeParse(parseJson(row.snapshot));
  const analysis = projectReviewAnalysisSchema.safeParse(parseJson(row.analysis));
  if (!snapshot.success || !analysis.success) {
    console.warn('[projects] Discarding a stored project review that no longer parses', { projectId });
    return null;
  }
  return {
    projectId: row.projectId,
    snapshot: snapshot.data,
    analysis: analysis.data,
    analysisVersion: row.analysisVersion,
    model: row.model,
    costMicros: row.costMicros,
    generatedAt: row.generatedAt,
  };
}

export async function saveProjectReview(review: StoredProjectReview): Promise<void> {
  const values = {
    snapshot: JSON.stringify(review.snapshot),
    analysis: JSON.stringify(review.analysis),
    analysisVersion: PROJECT_REVIEW_ANALYSIS_VERSION,
    model: review.model,
    costMicros: review.costMicros,
    generatedAt: review.generatedAt,
  };
  await db
    .insert(projectReports)
    .values({ id: newId(), projectId: review.projectId, ...values })
    .onConflictDoUpdate({ target: projectReports.projectId, set: values });
}

/**
 * 1-tap 生成：本地构造脱敏快照 → 调用模型 → 严格校验 → 覆盖存档。
 * 每次真实调用通过 recordLLMUsage('project_review', ...) 记入项目复盘用途。
 */
export async function generateProjectReview(
  projectId: string,
  options: GenerateProjectReviewOptions = {},
): Promise<StoredProjectReview> {
  const stats = await getProjectDetailStats(projectId);
  if (!stats) throw new Error('Project not found');
  if (stats.txCount === 0) throw new EmptyProjectError();
  const snapshot = buildProjectReviewSnapshot(stats);
  const settings = options.settings ?? PROJECT_REVIEW_SETTINGS;
  const at = new Date();
  const captured: { usage: TokenUsage | null; recorded: Promise<void> | null } = {
    usage: null,
    recorded: null,
  };
  const transport =
    options.transport ??
    createDeepSeekTransport(settings, options.http ?? fetch, (model, usage) => {
      captured.usage = usage;
      captured.recorded = recordLLMUsage('project_review', model, usage, at).catch((error) => {
        console.warn('[llm-usage] Failed to record project review usage', error);
      });
    });
  try {
    const analysis = await createProjectReviewAnalyzer(transport, settings.model)(snapshot, {
      signal: options.signal,
    });
    const stored: StoredProjectReview = {
      projectId,
      snapshot,
      analysis,
      analysisVersion: PROJECT_REVIEW_ANALYSIS_VERSION,
      model: settings.model,
      costMicros: captured.usage ? costMicros(settings.model, captured.usage, at) : 0,
      generatedAt: at.getTime(),
    };
    await saveProjectReview(stored);
    return stored;
  } finally {
    if (captured.recorded) await captured.recorded;
  }
}
