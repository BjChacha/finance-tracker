import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react-native';
import { useTransactionSuggestion, type UseTransactionSuggestionOptions } from '../hooks';
import {
  recommendTransaction,
  type Baseline,
  type TransactionSuggestion,
} from '../model';
import { ensureBaseline } from '../repository';

jest.mock('../repository', () => ({
  ensureBaseline: jest.fn(),
}));

jest.mock('../model', () => {
  const actual = jest.requireActual('../model');
  return { ...actual, recommendTransaction: jest.fn() };
});

const BASELINE = { v: 4 } as unknown as Baseline;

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

async function waitBaselineSuccess(qc: QueryClient) {
  await waitFor(() => {
    const state = qc.getQueryCache().find({ queryKey: ['suggest-baseline'] })?.state;
    expect(state?.status).toBe('success');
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
    jest.mocked(ensureBaseline).mockReset().mockResolvedValue(BASELINE);
    jest.mocked(recommendTransaction).mockReset().mockReturnValue(SUGGESTION);
  });

  afterEach(() => {
    for (const qc of clients) qc.clear();
    clients.length = 0;
    jest.useRealTimers();
  });

  it('组装输入并返回 recommendTransaction 的输出', async () => {
    const opts = baseOpts();
    const { qc, getLatest } = setup(opts);

    await waitBaselineSuccess(qc);
    await waitFor(() => expect(getLatest()).toBe(SUGGESTION));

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
      allowed: {
        categoryIds: ALLOWED_CATEGORIES,
        accountIds: ALLOWED_ACCOUNTS,
      },
    });
    expect(input.fixed?.categoryId).toBe('food');
    expect(input.fixed?.toAccountId).toBe('a2');
  });

  it('fixed 中的 null 原样透传，不被改成 undefined', async () => {
    const opts = baseOpts({
      fixed: { categoryId: null, accountId: 'a1', toAccountId: null },
    });
    const { qc } = setup(opts);

    await waitBaselineSuccess(qc);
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

    await waitBaselineSuccess(qc);
    await waitFor(() => expect(recommendTransaction).toHaveBeenCalledTimes(1));

    const input = jest.mocked(recommendTransaction).mock.calls[0]![1];
    expect(input.fixed?.categoryId).toBeUndefined();
    expect(input.fixed?.accountId).toBeUndefined();
    expect(input.fixed?.toAccountId).toBeUndefined();
  });

  it.each([null, 0, -100])('amountBaseCents 为 %p 时返回 null', async (amount) => {
    const { qc, getLatest } = setup(baseOpts({ amountBaseCents: amount }));

    await waitBaselineSuccess(qc);
    expect(getLatest()).toBeNull();
    expect(recommendTransaction).not.toHaveBeenCalled();
  });

  it('enabled=false 时不查基线并返回 null', () => {
    const { qc, getLatest } = setup(baseOpts({ enabled: false }));

    expect(getLatest()).toBeNull();
    expect(ensureBaseline).not.toHaveBeenCalled();
    expect(recommendTransaction).not.toHaveBeenCalled();
    const state = qc.getQueryCache().find({ queryKey: ['suggest-baseline'] })?.state;
    expect(state?.fetchStatus).toBe('idle');
    expect(state?.data).toBeUndefined();
  });

  it('useMemo 不依赖 fixed 对象身份，但响应字段值变化', async () => {
    const opts = baseOpts();
    const { qc, getLatest, update } = setup(opts);

    await waitBaselineSuccess(qc);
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
