jest.mock('@/db/settings', () => ({
  getSetting: jest.fn(),
  setSetting: jest.fn(),
  getSettingSync: jest.fn(() => null),
}));

import { getSetting, setSetting } from '@/db/settings';
import {
  MAX_SUGGESTION_CORRECTIONS,
  SUGGESTION_CORRECTIONS_KEY,
  getCategoryStats,
  getSuggestionCorrections,
  hitRate,
  recordCategoryOutcome,
  recordCategoryOutcomes,
  recordSuggestionCorrection,
  resetCorrectionWriteQueueForTests,
  type CategoryStats,
  type SuggestionCorrectionEvent,
} from '../stats';

const mockGetSetting = getSetting as unknown as jest.Mock;
const mockSetSetting = setSetting as unknown as jest.Mock;
const mockStore = new Map<string, unknown>();

function event(partial: Partial<SuggestionCorrectionEvent> = {}): SuggestionCorrectionEvent {
  return {
    noteKey: '瑞幸咖啡',
    amountBucket: '10-30',
    currency: 'CNY',
    hour: 9,
    predictedCategoryId: 'food',
    chosenCategoryId: 'drinks',
    origin: 'suggestion',
    accepted: false,
    at: 1_790_000_000_000,
    ...partial,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
  resetCorrectionWriteQueueForTests();
  mockGetSetting.mockImplementation(async (key: string) =>
    mockStore.has(key) ? mockStore.get(key) : null,
  );
  mockSetSetting.mockImplementation(async (key: string, value: unknown) => {
    mockStore.set(key, value);
  });
});

describe('correction event ring buffer', () => {
  it('按顺序追加纠偏事件并持久化到 settings', async () => {
    const first = event();
    const second = event({ noteKey: '山姆会员店', chosenCategoryId: 'groceries', accepted: false });
    await recordSuggestionCorrection(first);
    await recordSuggestionCorrection(second);

    expect(mockStore.get(SUGGESTION_CORRECTIONS_KEY)).toEqual([first, second]);
    expect(await getSuggestionCorrections()).toEqual([first, second]);
  });

  it('写入时清洗越界字段（hour 夹到 0-23、字符串截断、非法 at 回退当前时间）', async () => {
    const before = Date.now();
    await recordSuggestionCorrection(
      event({
        noteKey: 'n'.repeat(80),
        amountBucket: 'b'.repeat(40),
        currency: 'C'.repeat(20),
        hour: 99,
        at: Number.NaN,
      }),
    );
    const [saved] = await getSuggestionCorrections();
    expect(saved?.noteKey).toHaveLength(60);
    expect(saved?.amountBucket).toHaveLength(16);
    expect(saved?.currency).toHaveLength(8);
    expect(saved?.hour).toBe(23);
    expect(saved?.at).toBeGreaterThanOrEqual(before);
  });

  it('环形缓冲只保留最近 300 条', async () => {
    const existing = Array.from({ length: MAX_SUGGESTION_CORRECTIONS }, (_, index) =>
      event({ noteKey: `old-${index}`, at: index }),
    );
    mockStore.set(SUGGESTION_CORRECTIONS_KEY, existing);

    await recordSuggestionCorrection(event({ noteKey: 'new-0', at: 300 }));
    await recordSuggestionCorrection(event({ noteKey: 'new-1', at: 301 }));

    const saved = await getSuggestionCorrections();
    expect(saved).toHaveLength(MAX_SUGGESTION_CORRECTIONS);
    expect(saved[0]?.noteKey).toBe('old-2');
    expect(saved[saved.length - 1]?.noteKey).toBe('new-1');
  });

  it('读取时过滤损坏条目，非数组存储视为空', async () => {
    expect(await getSuggestionCorrections()).toEqual([]);

    mockStore.set(SUGGESTION_CORRECTIONS_KEY, [
      null,
      { noteKey: 'x' },
      event({ noteKey: 'ok' }),
      event({ origin: 'bogus' as never }),
      event({ hour: 'bad' as never }),
    ]);
    expect(await getSuggestionCorrections()).toEqual([event({ noteKey: 'ok' })]);

    mockStore.set(SUGGESTION_CORRECTIONS_KEY, { not: 'an array' });
    expect(await getSuggestionCorrections()).toEqual([]);
  });

  it('连续 fire-and-forget 写入串行化，不会互相覆盖', async () => {
    await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        recordSuggestionCorrection(event({ noteKey: `note-${index}`, at: index })),
      ),
    );
    const saved = await getSuggestionCorrections();
    expect(saved.map((item) => item.noteKey)).toEqual([
      'note-0',
      'note-1',
      'note-2',
      'note-3',
      'note-4',
    ]);
  });
});

describe('existing category stats counters', () => {
  it('累计并计算命中率', async () => {
    await recordCategoryOutcome({
      suggestionOffered: true,
      suggestionAccepted: true,
      nlOffered: true,
      nlAccepted: false,
    });
    await recordCategoryOutcome({
      suggestionOffered: true,
      suggestionAccepted: false,
      nlOffered: false,
      nlAccepted: false,
    });
    const stats = await getCategoryStats();
    expect(stats).toEqual({
      suggestionAccepted: 1,
      suggestionTotal: 2,
      nlAccepted: 0,
      nlTotal: 1,
    });
    expect(hitRate(stats, 'suggestion')).toBe(0.5);
    expect(hitRate(stats, 'nl')).toBe(0);
    expect(hitRate({ suggestionAccepted: 0, suggestionTotal: 0, nlAccepted: 0, nlTotal: 0 }, 'suggestion')).toBeNull();
  });
});

describe('category outcome stats', () => {
  let stored: CategoryStats | null = null;

  beforeEach(() => {
    stored = null;
    jest.mocked(getSetting).mockReset();
    jest.mocked(setSetting).mockReset();
    jest.mocked(getSetting).mockImplementation(async () => stored);
    jest.mocked(setSetting).mockImplementation(async (_key, value) => {
      stored = value as CategoryStats;
    });
  });

  it('aggregates a batch into one read-modify-write so every item counts', async () => {
    await recordCategoryOutcomes([
      {
        suggestionOffered: true,
        suggestionAccepted: false,
        nlOffered: true,
        nlAccepted: true,
      },
      {
        suggestionOffered: true,
        suggestionAccepted: true,
        nlOffered: false,
        nlAccepted: false,
      },
      {
        suggestionOffered: false,
        suggestionAccepted: false,
        nlOffered: true,
        nlAccepted: false,
      },
    ]);

    expect(await getCategoryStats()).toEqual({
      suggestionAccepted: 1,
      suggestionTotal: 2,
      nlAccepted: 1,
      nlTotal: 2,
    });
    expect(setSetting).toHaveBeenCalledTimes(1);
  });

  it('serializes concurrent single outcomes so increments do not overwrite each other', async () => {
    await Promise.all([
      recordCategoryOutcome({
        suggestionOffered: true,
        suggestionAccepted: true,
        nlOffered: false,
        nlAccepted: false,
      }),
      recordCategoryOutcome({
        suggestionOffered: true,
        suggestionAccepted: false,
        nlOffered: true,
        nlAccepted: true,
      }),
    ]);

    expect(await getCategoryStats()).toEqual({
      suggestionAccepted: 1,
      suggestionTotal: 2,
      nlAccepted: 1,
      nlTotal: 1,
    });
    expect(setSetting).toHaveBeenCalledTimes(2);
  });

  it('keeps later queued writes running after one write fails', async () => {
    jest.mocked(setSetting).mockRejectedValueOnce(new Error('disk full'));
    await expect(
      recordCategoryOutcome({
        suggestionOffered: true,
        suggestionAccepted: true,
        nlOffered: false,
        nlAccepted: false,
      }),
    ).rejects.toThrow('disk full');
    await recordCategoryOutcome({
      suggestionOffered: false,
      suggestionAccepted: false,
      nlOffered: true,
      nlAccepted: true,
    });

    expect(await getCategoryStats()).toEqual({
      suggestionAccepted: 0,
      suggestionTotal: 0,
      nlAccepted: 1,
      nlTotal: 1,
    });
  });
});
