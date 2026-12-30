import { QueryClient } from '@tanstack/react-query';
import type { SuggestionCorrectionEvent } from '@/features/rules/stats';
import { getSuggestionCorrections } from '@/features/rules/stats';
import { MIN_AUTO_SELECT_SCORE, buildBaseline, type Baseline } from '../model';
import {
  readCachedBaseline,
  rebuildBaselineIfNeeded,
  refreshRuleCandidates,
  writeCalibration,
} from '../repository';
import {
  resetSuggestionFlywheelForTests,
  runSuggestionFlywheel,
  SUGGESTIONS_QUERY_KEYS,
  warmSuggestionsFromCache,
} from '../flywheel';
import type { RuleCandidateListItem } from '../repository';

jest.mock('../repository', () => ({
  readCachedBaseline: jest.fn(),
  rebuildBaselineIfNeeded: jest.fn(),
  refreshRuleCandidates: jest.fn(),
  writeCalibration: jest.fn(),
}));
jest.mock('@/features/rules/stats', () => ({
  getSuggestionCorrections: jest.fn(),
}));

const BASELINE = buildBaseline([]);
const CANDIDATES: RuleCandidateListItem[] = [
  {
    keyword: '瑞幸咖啡',
    matchType: 'expense',
    categoryId: 'food',
    hitCount: 3,
    consistency: 1,
    categoryName: '餐饮',
  },
];
const EVENTS: SuggestionCorrectionEvent[] = Array.from({ length: 4 }, () => ({
  noteKey: '瑞幸咖啡',
  amountBucket: '10-30',
  currency: 'CNY',
  hour: 9,
  predictedCategoryId: 'food',
  chosenCategoryId: 'food',
  origin: 'suggestion' as const,
  accepted: true,
  at: Date.now(),
}));

const rebuild = jest.mocked(rebuildBaselineIfNeeded);
const corrections = jest.mocked(getSuggestionCorrections);
const saveCalibration = jest.mocked(writeCalibration);
const discover = jest.mocked(refreshRuleCandidates);

beforeEach(() => {
  jest.clearAllMocks();
  resetSuggestionFlywheelForTests();
  rebuild.mockResolvedValue(BASELINE);
  corrections.mockResolvedValue(EVENTS);
  saveCalibration.mockImplementation(async (calibration) => calibration);
  discover.mockResolvedValue(CANDIDATES);
});

describe('runSuggestionFlywheel', () => {
  it('重建基线 → 重算校准 → 发现候选 → 预热三份 React Query 缓存', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    const result = await runSuggestionFlywheel(qc);

    expect(result.baseline).toBe(BASELINE);
    expect(result.calibration.autoSelectMinScore).toBe(MIN_AUTO_SELECT_SCORE);
    // 4 次无条件采纳 → 1 + 0.08 * 4 = 1.32，夹到上限 1.25
    expect(result.calibration.correctionWeights['瑞幸咖啡|10-30|food']).toBe(1.25);
    expect(result.candidates).toBe(CANDIDATES);

    expect(qc.getQueryData(SUGGESTIONS_QUERY_KEYS.baseline)).toBe(BASELINE);
    expect(qc.getQueryData(SUGGESTIONS_QUERY_KEYS.calibration)).toEqual(result.calibration);
    expect(qc.getQueryData(SUGGESTIONS_QUERY_KEYS.ruleCandidates)).toBe(CANDIDATES);

    expect(saveCalibration).toHaveBeenCalledWith(result.calibration);
    // 顺序：先重建基线，再读纠偏事件、写校准，最后发现规则候选
    expect(rebuild.mock.invocationCallOrder[0]).toBeLessThan(
      corrections.mock.invocationCallOrder[0]!,
    );
    expect(corrections.mock.invocationCallOrder[0]).toBeLessThan(
      saveCalibration.mock.invocationCallOrder[0]!,
    );
    expect(saveCalibration.mock.invocationCallOrder[0]).toBeLessThan(
      discover.mock.invocationCallOrder[0]!,
    );
  });

  it('单飞互斥：进行中再次调用复用同一个 Promise，不重复执行', async () => {
    let resolveRebuild!: (baseline: Baseline) => void;
    const pending = new Promise<Baseline>((resolve) => {
      resolveRebuild = resolve;
    });
    rebuild.mockReturnValueOnce(pending);

    const first = runSuggestionFlywheel();
    const second = runSuggestionFlywheel();
    expect(second).toBe(first);
    expect(rebuild).toHaveBeenCalledTimes(1);

    resolveRebuild(BASELINE);
    await first;

    // 完成后释放单飞锁，下一次调用会重新执行
    await runSuggestionFlywheel();
    expect(rebuild).toHaveBeenCalledTimes(2);
  });

  it('失败后释放单飞锁，下一次调用可重试', async () => {
    rebuild.mockRejectedValueOnce(new Error('db down'));

    await expect(runSuggestionFlywheel()).rejects.toThrow('db down');
    expect(discover).not.toHaveBeenCalled();

    await expect(runSuggestionFlywheel()).resolves.toMatchObject({ baseline: BASELINE });
    expect(rebuild).toHaveBeenCalledTimes(2);
  });

  it('不传 queryClient 时只计算并返回结果', async () => {
    const result = await runSuggestionFlywheel();
    expect(result.baseline).toBe(BASELINE);
    expect(result.candidates).toBe(CANDIDATES);
  });
});

describe('warmSuggestionsFromCache', () => {
  it('只读 settings 缓存的基线并写入 Query 缓存（不触发重建）', async () => {
    jest.mocked(readCachedBaseline).mockResolvedValue(BASELINE);
    const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });

    await warmSuggestionsFromCache(qc);

    expect(qc.getQueryData(SUGGESTIONS_QUERY_KEYS.baseline)).toBe(BASELINE);
    expect(rebuild).not.toHaveBeenCalled();
  });
});
