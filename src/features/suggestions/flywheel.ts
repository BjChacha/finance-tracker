import type { QueryClient } from '@tanstack/react-query';
import { getSuggestionCorrections } from '@/features/rules/stats';
import { buildCalibration } from './calibration';
import {
  readCachedBaseline,
  rebuildBaselineIfNeeded,
  refreshRuleCandidates,
  writeCalibration,
  type RuleCandidateListItem,
} from './repository';
import type { Baseline, SuggestionCalibration } from './model';

export type SuggestionFlywheelResult = {
  baseline: Baseline;
  calibration: SuggestionCalibration;
  candidates: RuleCandidateListItem[];
};

export const SUGGESTIONS_QUERY_KEYS = {
  baseline: ['suggest-baseline'] as const,
  calibration: ['suggest-calibration'] as const,
  ruleCandidates: ['rule-candidates'] as const,
};

let inFlight: Promise<SuggestionFlywheelResult> | null = null;

async function execute(queryClient?: QueryClient): Promise<SuggestionFlywheelResult> {
  const baseline = await rebuildBaselineIfNeeded();
  const events = await getSuggestionCorrections();
  const calibration = await writeCalibration(buildCalibration(events, Date.now()));
  const candidates = await refreshRuleCandidates();
  if (queryClient) {
    queryClient.setQueryData(SUGGESTIONS_QUERY_KEYS.baseline, baseline);
    queryClient.setQueryData(SUGGESTIONS_QUERY_KEYS.calibration, calibration);
    queryClient.setQueryData(SUGGESTIONS_QUERY_KEYS.ruleCandidates, candidates);
  }
  return { baseline, calibration, candidates };
}

/**
 * 空闲知识飞轮：重建 baseline v5 → 重算校准阈值/纠偏权重 → 发现规则候选 →
 * 预热 Query 缓存。单飞互斥：进行中的调用直接复用同一个 in-flight Promise。
 */
export function runSuggestionFlywheel(
  queryClient?: QueryClient,
): Promise<SuggestionFlywheelResult> {
  if (inFlight) return inFlight;
  const run = execute(queryClient).finally(() => {
    inFlight = null;
  });
  inFlight = run;
  return run;
}

/** 预热失败或缓存为空时读取当前基线（不触发扫描） */
export async function warmSuggestionsFromCache(queryClient: QueryClient): Promise<void> {
  const baseline = await readCachedBaseline();
  queryClient.setQueryData(SUGGESTIONS_QUERY_KEYS.baseline, baseline);
}

/** 测试用：清空单飞状态 */
export function resetSuggestionFlywheelForTests(): void {
  inFlight = null;
}
