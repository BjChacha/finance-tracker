import { getSetting, setSetting } from '@/db/settings';
import {
  getCategoryStats,
  recordCategoryOutcome,
  recordCategoryOutcomes,
  type CategoryStats,
} from '../stats';

jest.mock('@/db/settings', () => ({
  getSetting: jest.fn(),
  setSetting: jest.fn(),
}));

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
