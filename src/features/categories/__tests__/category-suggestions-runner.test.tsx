import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { showDialog, showToast } from '@/components/dialog';
import { runCategorySuggestionsIfNeeded } from '../ai-suggestions';
import {
  CATEGORY_SUGGESTIONS_FOREGROUND_DEBOUNCE_MS,
  CATEGORY_SUGGESTIONS_LAUNCH_DELAY_MS,
  CategorySuggestionsRunner,
} from '../CategorySuggestionsRunner';
import type { CategorySuggestionsRunResult } from '../suggestion-types';

jest.mock('../ai-suggestions', () => ({
  runCategorySuggestionsIfNeeded: jest.fn(),
}));
jest.mock('@/components/dialog', () => ({ showDialog: jest.fn(), showToast: jest.fn() }));

let mockPathname = '/';
jest.mock('expo-router', () => ({ usePathname: () => mockPathname }));

type AppStateHandler = (state: string) => void;
let appStateHandler: AppStateHandler | null = null;
let appStateRemove: jest.Mock;

const run = jest.mocked(runCategorySuggestionsIfNeeded);

const UPDATED_RESULT: CategorySuggestionsRunResult = {
  ran: true,
  updated: true,
  aiUsed: false,
  offlineOnly: true,
  failed: false,
  store: null,
};

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <CategorySuggestionsRunner />
    </QueryClientProvider>,
  );
  return { client, view };
}

function rerenderView(
  view: ReturnType<typeof render>,
  client: QueryClient,
) {
  view.rerender(
    <QueryClientProvider client={client}>
      <CategorySuggestionsRunner />
    </QueryClientProvider>,
  );
}

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

function emitAppState(state: string) {
  act(() => {
    appStateHandler?.(state);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockPathname = '/';
  appStateHandler = null;
  appStateRemove = jest.fn();
  (AppState as unknown as { currentState: string }).currentState = 'active';
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation(((_event: string, handler: AppStateHandler) => {
      appStateHandler = handler;
      return { remove: appStateRemove };
    }) as never);
  run.mockResolvedValue(UPDATED_RESULT);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('CategorySuggestionsRunner', () => {
  it('启动约 18 秒后才执行，新建议保存后刷新分类建议缓存', async () => {
    const { client } = mount();
    const invalidate = jest.spyOn(client, 'invalidateQueries');

    await advance(CATEGORY_SUGGESTIONS_LAUNCH_DELAY_MS - 1);
    expect(run).not.toHaveBeenCalled();

    await advance(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['category-ai-suggestions'] });
  });

  it('没有保存新建议时不刷新缓存', async () => {
    run.mockResolvedValue({ ...UPDATED_RESULT, updated: false });
    const { client } = mount();
    const invalidate = jest.spyOn(client, 'invalidateQueries');

    await advance(CATEGORY_SUGGESTIONS_LAUNCH_DELAY_MS);

    expect(run).toHaveBeenCalledTimes(1);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('background → active 经过防抖后触发；重复 active 不重复触发', async () => {
    mount();
    await advance(CATEGORY_SUGGESTIONS_LAUNCH_DELAY_MS);
    run.mockClear();

    emitAppState('background');
    await advance(10_000);
    expect(run).not.toHaveBeenCalled();

    emitAppState('active');
    await advance(CATEGORY_SUGGESTIONS_FOREGROUND_DEBOUNCE_MS - 1);
    expect(run).not.toHaveBeenCalled();

    await advance(1);
    expect(run).toHaveBeenCalledTimes(1);

    run.mockClear();
    emitAppState('active');
    await advance(5_000);
    expect(run).not.toHaveBeenCalled();
  });

  it.each(['/quick-add-transaction', '/natural-language-transaction'])(
    '快捷方式路由 %s 上完全不执行、不监听（不打断交接流程）',
    async (route) => {
      mockPathname = route;
      const { view } = mount();

      await advance(60_000);
      emitAppState('background');
      emitAppState('active');
      await advance(10_000);

      expect(run).not.toHaveBeenCalled();
      expect(AppState.addEventListener).not.toHaveBeenCalled();
      view.unmount();
    },
  );

  it('从快捷方式路由落到常规页签后开始正常运行', async () => {
    mockPathname = '/quick-add-transaction';
    const { client, view } = mount();
    await advance(20_000);
    expect(run).not.toHaveBeenCalled();

    mockPathname = '/ledger';
    rerenderView(view, client);

    await advance(CATEGORY_SUGGESTIONS_LAUNCH_DELAY_MS - 1);
    expect(run).not.toHaveBeenCalled();
    await advance(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('失败只 console.warn，不崩溃且不弹任何对话框/提示', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    run.mockRejectedValue(new Error('boom'));
    mount();

    await advance(CATEGORY_SUGGESTIONS_LAUNCH_DELAY_MS);

    expect(warn).toHaveBeenCalledWith(
      '[category-suggestions] periodic check skipped',
      expect.any(Error),
    );
    expect(showDialog).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('正常运行全程不弹任何对话框/提示，卸载时移除 AppState 监听', async () => {
    const { view } = mount();
    await advance(CATEGORY_SUGGESTIONS_LAUNCH_DELAY_MS);
    emitAppState('background');
    emitAppState('active');
    await advance(CATEGORY_SUGGESTIONS_FOREGROUND_DEBOUNCE_MS);

    expect(run).toHaveBeenCalledTimes(2);
    expect(showDialog).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();

    view.unmount();
    expect(appStateRemove).toHaveBeenCalledTimes(1);
  });

  it('挂载后立刻卸载：取消启动定时器', async () => {
    const { view } = mount();
    view.unmount();

    await advance(60_000);
    expect(run).not.toHaveBeenCalled();
    expect(appStateRemove).toHaveBeenCalledTimes(1);
  });
});
