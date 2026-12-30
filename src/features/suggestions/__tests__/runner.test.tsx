import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { showDialog, showToast } from '@/components/dialog';
import { markSuggestionsDirty, resetSuggestionsDirtyForTests } from '../dirty';
import { runSuggestionFlywheel } from '../flywheel';
import {
  CALIBRATION_DIRTY_DEBOUNCE_MS,
  CALIBRATION_FOREGROUND_DEBOUNCE_MS,
  CALIBRATION_LAUNCH_DELAY_MS,
  SuggestionCalibrationRunner,
} from '../SuggestionCalibrationRunner';

jest.mock('../flywheel', () => ({ runSuggestionFlywheel: jest.fn() }));
jest.mock('@/components/dialog', () => ({ showDialog: jest.fn(), showToast: jest.fn() }));

let mockPathname = '/';
jest.mock('expo-router', () => ({ usePathname: () => mockPathname }));

type AppStateHandler = (state: string) => void;
let appStateHandler: AppStateHandler | null = null;
let appStateRemove: jest.Mock;

const flywheel = jest.mocked(runSuggestionFlywheel);

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <SuggestionCalibrationRunner />
    </QueryClientProvider>,
  );
  return { client, view };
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
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, handler: AppStateHandler) => {
    appStateHandler = handler;
    return { remove: appStateRemove };
  }) as never);
  flywheel.mockResolvedValue(undefined as never);
});

afterEach(() => {
  resetSuggestionsDirtyForTests();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('SuggestionCalibrationRunner', () => {
  it('启动后约 14 秒才执行，传入 queryClient 预热缓存', async () => {
    const { client } = mount();

    await advance(CALIBRATION_LAUNCH_DELAY_MS - 1);
    expect(flywheel).not.toHaveBeenCalled();

    await advance(1);
    expect(flywheel).toHaveBeenCalledTimes(1);
    expect(flywheel).toHaveBeenCalledWith(client);
  });

  it('挂载后立刻卸载：取消启动定时器并移除 AppState 监听', async () => {
    const { view } = mount();
    view.unmount();

    await advance(60_000);
    expect(flywheel).not.toHaveBeenCalled();
    expect(appStateRemove).toHaveBeenCalledTimes(1);
  });

  it('background → active 经过防抖后触发；重复 active 不重复触发', async () => {
    mount();
    await advance(CALIBRATION_LAUNCH_DELAY_MS);
    flywheel.mockClear();

    emitAppState('background');
    await advance(10_000);
    expect(flywheel).not.toHaveBeenCalled();

    emitAppState('active');
    await advance(CALIBRATION_FOREGROUND_DEBOUNCE_MS - 1);
    expect(flywheel).not.toHaveBeenCalled();

    await advance(1);
    expect(flywheel).toHaveBeenCalledTimes(1);

    flywheel.mockClear();
    emitAppState('active');
    await advance(5_000);
    expect(flywheel).not.toHaveBeenCalled();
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
      act(() => {
        markSuggestionsDirty();
      });
      await advance(10_000);

      expect(flywheel).not.toHaveBeenCalled();
      expect(AppState.addEventListener).not.toHaveBeenCalled();
      view.unmount();
    },
  );

  it('从快捷方式路由落到常规页签后开始正常运行', async () => {
    mockPathname = '/quick-add-transaction';
    const { client, view } = mount();
    await advance(20_000);
    expect(flywheel).not.toHaveBeenCalled();

    mockPathname = '/ledger';
    view.rerender(
      <QueryClientProvider client={client}>
        <SuggestionCalibrationRunner />
      </QueryClientProvider>,
    );

    await advance(CALIBRATION_LAUNCH_DELAY_MS - 1);
    expect(flywheel).not.toHaveBeenCalled();
    await advance(1);
    expect(flywheel).toHaveBeenCalledTimes(1);
  });

  it('交易写入标脏后防抖合并连续通知，空闲时触发一次刷新', async () => {
    mount();
    await advance(CALIBRATION_LAUNCH_DELAY_MS);
    flywheel.mockClear();

    act(() => {
      markSuggestionsDirty();
    });
    await advance(1_000);
    act(() => {
      markSuggestionsDirty();
    });

    await advance(CALIBRATION_DIRTY_DEBOUNCE_MS - 1);
    expect(flywheel).not.toHaveBeenCalled();

    await advance(1);
    expect(flywheel).toHaveBeenCalledTimes(1);
  });

  it('后台期间标脏不触发；回到前台后按前台防抖刷新', async () => {
    mount();
    await advance(CALIBRATION_LAUNCH_DELAY_MS);
    flywheel.mockClear();

    emitAppState('background');
    act(() => {
      markSuggestionsDirty();
    });
    await advance(20_000);
    expect(flywheel).not.toHaveBeenCalled();

    emitAppState('active');
    await advance(CALIBRATION_FOREGROUND_DEBOUNCE_MS);
    expect(flywheel).toHaveBeenCalledTimes(1);
  });

  it('飞轮失败只 console.warn，不崩溃且不弹任何对话框', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    flywheel.mockRejectedValue(new Error('boom'));
    mount();

    await advance(CALIBRATION_LAUNCH_DELAY_MS);

    expect(warn).toHaveBeenCalledWith('[suggestions] calibration skipped', expect.any(Error));
    expect(showDialog).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('正常运行全程不弹任何对话框/提示', async () => {
    mount();
    await advance(CALIBRATION_LAUNCH_DELAY_MS);
    emitAppState('background');
    emitAppState('active');
    await advance(CALIBRATION_FOREGROUND_DEBOUNCE_MS);
    act(() => {
      markSuggestionsDirty();
    });
    await advance(CALIBRATION_DIRTY_DEBOUNCE_MS);

    // 启动延时 1 次 + 回前台防抖 1 次 + 标脏防抖 1 次
    expect(flywheel).toHaveBeenCalledTimes(3);
    expect(showDialog).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });
});
