import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react-native';
import { useTransactionSuggestion, type UseTransactionSuggestionOptions } from '../hooks';
import {
  recommendTransaction,
  type Baseline,
  type SuggestionCalibration,
  type TransactionSuggestion,
} from '../model';
import { readCalibration, readCachedBaseline } from '../repository';

jest.mock('../repository', () => ({
  readCachedBaseline: jest.fn(),
  readCalibration: jest.fn(),
}));

jest.mock('../model', () => {
  const actual = jest.requireActual('../model');
  return { ...actual, recommendTransaction: jest.fn() };
});

const BASELINE = { v: 5, noteTokenEntries: [] } as unknown as Baseline;
const CALIBRATION: SuggestionCalibration = {
  autoSelectMinScore: 0.4,
  correctionWeights: { '瑞幸|10-30|food': 0.8 },
};

const SUGGESTION: TransactionSuggestion = {
  type: 'expense',
  categoryId: 'food',
  accountId: 'a1',
  toAccountId: null,
  typeSource: 'statistics',
  categorySource: 'statistics',
  accountSource: 'statistics',
  toAccountSource: 'none',
  categoryScores: new Map([['food', 1]]),
  accountScores: new Map([['a1', 1]]),
  transferPairs: [],
  autoSelectMinScore: 0.4,
};

const clients: QueryClient[] = [];

function setup(initial: UseTransactionSuggestionOptions) {
  // gcTime: Infinity 避免真实计时器残留让 Jest 进程挂起
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  clients.push(qc);
  let latest: TransactionSuggestion | null = null;

  function Harness({ opts }: { opts: UseTransactionSuggestionOptions }) {
    latest = useTransactionSuggestion(opts);
    return null;
  }

  const element = (opts: UseTransactionSuggestionOptions) => (
    <QueryClientProvider client={qc}>
      <Harness opts={opts} />
    </QueryClientProvider>
  );

  const view = render(element(initial));
  return {
    qc,
    getLatest: () => latest,
    update: (opts: UseTransactionSuggestionOptions) => view.rerender(element(opts)),
  };
}

async function waitSuggestionsLoaded(qc: QueryClient) {
  await waitFor(() => {
    const baseline = qc.getQueryCache().find({ queryKey: ['suggest-baseline'] })?.state;
    const calibration = qc.getQueryCache().find({ queryKey: ['suggest-calibration'] })?.state;
    expect(baseline?.status).toBe('success');
    expect(calibration?.status).toBe('success');
  });
}

const ALLOWED_CATEGORIES = new Set(['food']);
const ALLOWED_ACCOUNTS = new Set(['a1', 'a2']);

function baseOpts(overrides: Partial<UseTransactionSuggestionOptions> = {}): UseTransactionSuggestionOptions {
  return {
    type: null,
    fixed: { categoryId: 'food', accountId: null, toAccountId: 'a2' },
    amountBaseCents: 1500,
    currency: 'PEN',
    allowedCategoryIds: ALLOWED_CATEGORIES,
    allowedAccountIds: ALLOWED_ACCOUNTS,
    enabled: true,
    ...overrides,
  };
}

describe('useTransactionSuggestion', () => {
  beforeEach(() => {
    jest.useFakeTimers({
      doNotFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'setImmediate',
        'clearImmediate',
        'nextTick',
        'queueMicrotask',
        'performance',
        'hrtime',
      ],
    });
    jest.setSystemTime(new Date(2026, 6, 15, 14, 30, 0));
    jest.mocked(readCachedBaseline).mockReset().mockResolvedValue(BASELINE);
    jest.mocked(readCalibration).mockReset().mockResolvedValue(CALIBRATION);
    jest.mocked(recommendTransaction).mockReset().mockReturnValue(SUGGESTION);
  });

  afterEach(() => {
    for (const qc of clients) qc.clear();
    clients.length = 0;
    jest.useRealTimers();
  });

  it('只读缓存基线与校准，组装输入并返回 recommendTransaction 的输出', async () => {
    const opts = baseOpts();
    const { qc, getLatest } = setup(opts);

    await waitSuggestionsLoaded(qc);
    await waitFor(() => expect(getLatest()).toBe(SUGGESTION));

    expect(readCachedBaseline).toHaveBeenCalledTimes(1);
    expect(readCalibration).toHaveBeenCalledTimes(1);
    expect(recommendTransaction).toHaveBeenCalledTimes(1);
    const [baseline, input] = jest.mocked(recommendTransaction).mock.calls[0]!;
    expect(baseline).toBe(BASELINE);
    expect(input).toMatchObject({
      type: null,
      amountBaseCents: 1500,
      currency: 'PEN',
      today: '2026-07-15',
      hour: 14,
      weekday: 3,
      calibration: CALIBRATION,
      allowed: {
        categoryIds: ALLOWED_CATEGORIES,
        accountIds: ALLOWED_ACCOUNTS,
      },
    });
    expect(input.fixed?.categoryId).toBe('food');
    expect(input.fixed?.toAccountId).toBe('a2');
    expect(input.note).toBeUndefined();
  });

  it('note 去首尾空白后透传，且 note 变化会触发重算', async () => {
    const opts = baseOpts({ note: '  瑞幸  ' });
    const { qc, update } = setup(opts);

    await waitSuggestionsLoaded(qc);
    await waitFor(() => expect(recommendTransaction).toHaveBeenCalledTimes(1));
    expect(jest.mocked(recommendTransaction).mock.calls[0]![1].note).toBe('瑞幸');

    update(baseOpts({ note: '瑞幸' }));
    expect(recommendTransaction).toHaveBeenCalledTimes(1);

    update(baseOpts({ note: '山姆' }));
    await waitFor(() => expect(recommendTransaction).toHaveBeenCalledTimes(2));
    expect(jest.mocked(recommendTransaction).mock.calls[1]![1].note).toBe('山姆');
  });

  it('fixed 中的 null 原样透传，不被改成 undefined', async () => {
    const opts = baseOpts({
      fixed: { categoryId: null, accountId: 'a1', toAccountId: null },
    });
    const { qc } = setup(opts);

    await waitSuggestionsLoaded(qc);
    await waitFor(() => expect(recommendTransaction).toHaveBeenCalledTimes(1));

    const input = jest.mocked(recommendTransaction).mock.calls[0]![1];
    expect(input.fixed?.categoryId).toBeNull();
    expect(input.fixed?.accountId).toBe('a1');
    expect(input.fixed?.toAccountId).toBeNull();
  });

  it('未传 fixed 时字段为 undefined', async () => {
    const opts = baseOpts();
    delete opts.fixed;
    const { qc } = setup(opts);

    await waitSuggestionsLoaded(qc);
    await waitFor(() => expect(recommendTransaction).toHaveBeenCalledTimes(1));

    const input = jest.mocked(recommendTransaction).mock.calls[0]![1];
    expect(input.fixed?.categoryId).toBeUndefined();
    expect(input.fixed?.accountId).toBeUndefined();
    expect(input.fixed?.toAccountId).toBeUndefined();
  });

  it.each([null, 0, -100])('amountBaseCents 为 %p 时返回 null', async (amount) => {
    const { qc, getLatest } = setup(baseOpts({ amountBaseCents: amount }));

    await waitSuggestionsLoaded(qc);
    expect(getLatest()).toBeNull();
    expect(recommendTransaction).not.toHaveBeenCalled();
  });

  it('enabled=false 时不查缓存基线并返回 null', () => {
    const { qc, getLatest } = setup(baseOpts({ enabled: false }));

    expect(getLatest()).toBeNull();
    expect(readCachedBaseline).not.toHaveBeenCalled();
    expect(readCalibration).not.toHaveBeenCalled();
    expect(recommendTransaction).not.toHaveBeenCalled();
    const state = qc.getQueryCache().find({ queryKey: ['suggest-baseline'] })?.state;
    expect(state?.fetchStatus).toBe('idle');
    expect(state?.data).toBeUndefined();
  });

  it('校准读取失败时退回默认阈值，不影响推荐', async () => {
    jest.mocked(readCalibration).mockRejectedValue(new Error('corrupt settings'));
    const { qc, getLatest } = setup(baseOpts());

    await waitFor(() => {
      const baseline = qc.getQueryCache().find({ queryKey: ['suggest-baseline'] })?.state;
      const calibration = qc.getQueryCache().find({ queryKey: ['suggest-calibration'] })?.state;
      expect(baseline?.status).toBe('success');
      expect(calibration?.status).toBe('error');
    });
    await waitFor(() => expect(getLatest()).toBe(SUGGESTION));
    const input = jest.mocked(recommendTransaction).mock.calls[0]![1];
    expect(input.calibration).toEqual({
      autoSelectMinScore: 0.35,
      correctionWeights: {},
    });
  });

  it('useMemo 不依赖 fixed 对象身份，但响应字段值变化', async () => {
    const opts = baseOpts();
    const { qc, getLatest, update } = setup(opts);

    await waitSuggestionsLoaded(qc);
    await waitFor(() => expect(getLatest()).toBe(SUGGESTION));
    expect(recommendTransaction).toHaveBeenCalledTimes(1);

    // 新对象、同字段值：不应重新计算
    update(baseOpts({ fixed: { ...opts.fixed } }));
    expect(recommendTransaction).toHaveBeenCalledTimes(1);

    // 字段值变化：重新计算并传入新值
    update(baseOpts({ fixed: { ...opts.fixed, categoryId: 'other' } }));
    await waitFor(() => expect(recommendTransaction).toHaveBeenCalledTimes(2));
    expect(jest.mocked(recommendTransaction).mock.calls[1]![1].fixed?.categoryId).toBe('other');
  });
});
