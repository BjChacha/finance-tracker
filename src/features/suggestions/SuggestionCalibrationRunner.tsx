import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { usePathname } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { subscribeSuggestionsDirty } from './dirty';
import { runSuggestionFlywheel } from './flywheel';

/** 启动后延迟约 14 秒执行（让迁移/种子/补账先完成） */
export const CALIBRATION_LAUNCH_DELAY_MS = 14_000;
/** 回前台防抖 */
export const CALIBRATION_FOREGROUND_DEBOUNCE_MS = 1_500;
/** 交易写入后的空闲防抖刷新 */
export const CALIBRATION_DIRTY_DEBOUNCE_MS = 2_500;

/** 桌面快捷方式流程：透明弹层交接对时序极敏感，不做任何后台重建/弹窗 */
const SKIP_ROUTES = new Set(['/quick-add-transaction', '/natural-language-transaction']);

/**
 * 空闲知识飞轮 runner：
 * - 启动 ~14s 后、AppState background→foreground 时（防抖）重建 Baseline v5、
 *   更新校准阈值/纠偏权重、重新发现规则候选，并预热 React Query 缓存；
 * - 交易写入（invalidateTransactionData 标记脏）后防抖刷新，保持缓存热乎；
 * - 单飞互斥；快捷方式路由（记一笔 / 一句话记账）完全跳过；从不弹任何对话框。
 */
export function SuggestionCalibrationRunner() {
  const queryClient = useQueryClient();
  const pathname = usePathname();
  const skip = SKIP_ROUTES.has(pathname);
  const skipRef = useRef(skip);
  skipRef.current = skip;

  useEffect(() => {
    if (skip) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let active = AppState.currentState === 'active';

    const run = () => {
      if (!active || skipRef.current) return;
      void runSuggestionFlywheel(queryClient).catch((error: unknown) => {
        console.warn('[suggestions] calibration skipped', error);
      });
    };
    const schedule = (delayMs: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        run();
      }, delayMs);
    };

    schedule(CALIBRATION_LAUNCH_DELAY_MS);

    const appStateSub = AppState.addEventListener('change', (state) => {
      const wasActive = active;
      active = state === 'active';
      if (!wasActive && active) schedule(CALIBRATION_FOREGROUND_DEBOUNCE_MS);
    });

    const unsubscribeDirty = subscribeSuggestionsDirty(() => {
      if (active) schedule(CALIBRATION_DIRTY_DEBOUNCE_MS);
    });

    return () => {
      if (timer) clearTimeout(timer);
      appStateSub.remove();
      unsubscribeDirty();
    };
  }, [queryClient, skip]);

  return null;
}
