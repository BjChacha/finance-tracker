import { getSetting, setSetting } from '@/db/settings';

/**
 * 分类建议/识别的本地命中统计（Sure「影子对比」的本地等价物）：
 * 记录建议出现过多少次、用户保留了多少次，为将来调 AUTO_SELECT_MIN_SCORE
 * 阈值与 NL 提示词留数据。纯计数，不存任何交易内容。
 */
export type CategoryStats = {
  /** 统计建议自动选中的分类被用户保留的次数 / 出现总次数 */
  suggestionAccepted: number;
  suggestionTotal: number;
  /** 一句话记账识别的分类被保留次数 / 提供总次数 */
  nlAccepted: number;
  nlTotal: number;
};

const KEY = 'category.stats';
/** 更正/采纳事件环形缓冲区（最多 300 条），供校准与规则候选发现 */
export const SUGGESTION_CORRECTIONS_KEY = 'suggest.corrections.v1';
export const MAX_SUGGESTION_CORRECTIONS = 300;

export type SuggestionCorrectionOrigin = 'rule' | 'suggestion' | 'nl';

export type SuggestionCorrectionEvent = {
  /** 归一化备注键（tokenize / note-token 口径） */
  noteKey: string;
  /** 金额数量级分桶 */
  amountBucket: string;
  currency: string;
  /** 0-23 */
  hour: number;
  /** 系统此前给出的分类（规则 / 统计建议 / 一句话识别） */
  predictedCategoryId: string | null;
  /** 用户最终保存的分类 */
  chosenCategoryId: string | null;
  origin: SuggestionCorrectionOrigin;
  /** 用户是否保留了预测分类 */
  accepted: boolean;
  /** Unix 毫秒 */
  at: number;
};

const EMPTY: CategoryStats = {
  suggestionAccepted: 0,
  suggestionTotal: 0,
  nlAccepted: 0,
  nlTotal: 0,
};

export async function getCategoryStats(): Promise<CategoryStats> {
  const stored = await getSetting<Partial<CategoryStats>>(KEY);
  return { ...EMPTY, ...stored };
}

/** 一次保存交易后的结果上报（fire-and-forget，调用方不必 await） */
export async function recordCategoryOutcome(outcome: {
  /** 本次保存中统计建议曾自动选中分类 */
  suggestionOffered: boolean;
  /** 最终分类来源是统计建议 */
  suggestionAccepted: boolean;
  /** 本次保存来自一句话记账且模型给了分类 */
  nlOffered: boolean;
  /** 最终分类保留了模型给的分类 */
  nlAccepted: boolean;
}): Promise<void> {
  const current = await getCategoryStats();
  await setSetting(KEY, {
    suggestionAccepted:
      current.suggestionAccepted + (outcome.suggestionAccepted ? 1 : 0),
    suggestionTotal: current.suggestionTotal + (outcome.suggestionOffered ? 1 : 0),
    nlAccepted: current.nlAccepted + (outcome.nlAccepted ? 1 : 0),
    nlTotal: current.nlTotal + (outcome.nlOffered ? 1 : 0),
  });
}

/** 命中率（0-1）；分母为 0 返回 null（尚无数据） */
export function hitRate(stats: CategoryStats, kind: 'suggestion' | 'nl'): number | null {
  const total = kind === 'suggestion' ? stats.suggestionTotal : stats.nlTotal;
  const accepted = kind === 'suggestion' ? stats.suggestionAccepted : stats.nlAccepted;
  return total > 0 ? accepted / total : null;
}

function isValidCorrectionEvent(value: unknown): value is SuggestionCorrectionEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Partial<SuggestionCorrectionEvent>;
  if (typeof event.noteKey !== 'string') return false;
  if (typeof event.amountBucket !== 'string') return false;
  if (typeof event.currency !== 'string') return false;
  if (typeof event.hour !== 'number' || !Number.isFinite(event.hour)) return false;
  if (typeof event.accepted !== 'boolean') return false;
  if (typeof event.at !== 'number' || !Number.isFinite(event.at)) return false;
  if (event.origin !== 'rule' && event.origin !== 'suggestion' && event.origin !== 'nl') {
    return false;
  }
  if (event.predictedCategoryId !== null && typeof event.predictedCategoryId !== 'string') {
    return false;
  }
  if (event.chosenCategoryId !== null && typeof event.chosenCategoryId !== 'string') {
    return false;
  }
  return true;
}

function sanitizeCorrectionEvent(event: SuggestionCorrectionEvent): SuggestionCorrectionEvent {
  return {
    noteKey: String(event.noteKey ?? '').slice(0, 60),
    amountBucket: String(event.amountBucket ?? '').slice(0, 16),
    currency: String(event.currency ?? 'CNY').slice(0, 8),
    hour: Number.isFinite(event.hour) ? Math.max(0, Math.min(23, Math.trunc(event.hour))) : 0,
    predictedCategoryId: event.predictedCategoryId ?? null,
    chosenCategoryId: event.chosenCategoryId ?? null,
    origin: event.origin,
    accepted: Boolean(event.accepted),
    at: Number.isFinite(event.at) ? event.at : Date.now(),
  };
}

/** 读取纠偏事件（旧 -> 新） */
export async function getSuggestionCorrections(): Promise<SuggestionCorrectionEvent[]> {
  const stored = await getSetting<unknown>(SUGGESTION_CORRECTIONS_KEY);
  if (!Array.isArray(stored)) return [];
  return stored.filter(isValidCorrectionEvent);
}

// 串行化读-改-写，避免快速连续保存时互相覆盖
let correctionWriteQueue: Promise<void> = Promise.resolve();

/** fire-and-forget 追加一条纠偏事件；环形缓冲只保留最近 MAX_SUGGESTION_CORRECTIONS 条 */
export function recordSuggestionCorrection(event: SuggestionCorrectionEvent): Promise<void> {
  const run = correctionWriteQueue.then(async () => {
    const current = await getSuggestionCorrections();
    const next = [...current, sanitizeCorrectionEvent(event)].slice(
      -MAX_SUGGESTION_CORRECTIONS,
    );
    await setSetting(SUGGESTION_CORRECTIONS_KEY, next);
  });
  correctionWriteQueue = run.catch(() => undefined);
  return run;
}

/** 测试用：重置写队列（不触碰持久化数据） */
export function resetCorrectionWriteQueueForTests(): void {
  correctionWriteQueue = Promise.resolve();
}
