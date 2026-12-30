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

export type CategoryOutcome = {
  /** 本次保存中统计建议曾自动选中分类 */
  suggestionOffered: boolean;
  /** 最终分类来源是统计建议 */
  suggestionAccepted: boolean;
  /** 本次保存来自一句话记账且模型给了分类 */
  nlOffered: boolean;
  /** 最终分类保留了模型给的分类 */
  nlAccepted: boolean;
};

const KEY = 'category.stats';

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

/**
 * 串行化所有读-改-写，避免多笔保存并发上报时互相覆盖（批量保存每笔都计入）。
 * 队列自身吞掉失败以保证后续任务继续执行；调用方仍收到当前任务的错误。
 */
let statsQueue: Promise<void> = Promise.resolve();

function enqueue(task: () => Promise<void>): Promise<void> {
  const run = statsQueue.then(task, task);
  statsQueue = run.catch(() => undefined);
  return run;
}

/** 一次保存后的结果上报（fire-and-forget，调用方不必 await） */
export async function recordCategoryOutcome(outcome: CategoryOutcome): Promise<void> {
  return recordCategoryOutcomes([outcome]);
}

/** 批量上报：聚合计算后单次读-改-写，保证 N 笔全部计入且只落一次设置 */
export async function recordCategoryOutcomes(
  outcomes: readonly CategoryOutcome[],
): Promise<void> {
  if (outcomes.length === 0) return;
  return enqueue(async () => {
    const current = await getCategoryStats();
    const delta: CategoryStats = {
      suggestionAccepted: 0,
      suggestionTotal: 0,
      nlAccepted: 0,
      nlTotal: 0,
    };
    for (const outcome of outcomes) {
      if (outcome.suggestionAccepted) delta.suggestionAccepted += 1;
      if (outcome.suggestionOffered) delta.suggestionTotal += 1;
      if (outcome.nlAccepted) delta.nlAccepted += 1;
      if (outcome.nlOffered) delta.nlTotal += 1;
    }
    await setSetting(KEY, {
      suggestionAccepted: current.suggestionAccepted + delta.suggestionAccepted,
      suggestionTotal: current.suggestionTotal + delta.suggestionTotal,
      nlAccepted: current.nlAccepted + delta.nlAccepted,
      nlTotal: current.nlTotal + delta.nlTotal,
    });
  });
}

/** 命中率（0-1）；分母为 0 返回 null（尚无数据） */
export function hitRate(stats: CategoryStats, kind: 'suggestion' | 'nl'): number | null {
  const total = kind === 'suggestion' ? stats.suggestionTotal : stats.nlTotal;
  const accepted = kind === 'suggestion' ? stats.suggestionAccepted : stats.nlAccepted;
  return total > 0 ? accepted / total : null;
}
