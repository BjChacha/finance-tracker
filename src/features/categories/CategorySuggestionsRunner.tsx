import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { usePathname } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { runCategorySuggestionsIfNeeded } from './ai-suggestions';
import { CATEGORY_AI_SUGGESTIONS_QUERY_KEY } from './suggestion-types';

/** 启动后延迟约 18 秒执行，避开冷启、迁移、播种与自动记账报告窗口 */
export const CATEGORY_SUGGESTIONS_LAUNCH_DELAY_MS = 18_000;
/** 回前台防抖 */
export const CATEGORY_SUGGESTIONS_FOREGROUND_DEBOUNCE_MS = 2_000;

/** 桌面快捷方式透明弹层：禁止后台分析或任何启动期弹窗干扰交接时序 */
const SKIP_ROUTES = new Set(['/quick-add-transaction', '/natural-language-transaction']);

/**
 * 分类智能建议后台定时检查 runner：
 * - 每 14 天最多自动运行一次（且近 90 天至少 20 笔交易、数据签名变化）；
 * - 失败退避 24 小时，单飞互斥；
 * - 绝不弹出模态框，绝不在快捷方式流程运行。
 */
export function CategorySuggestionsRunner() {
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
      void runCategorySuggestionsIfNeeded()
        .then((result) => {
          if (result.updated) {
            void queryClient.invalidateQueries({ queryKey: CATEGORY_AI_SUGGESTIONS_QUERY_KEY });
          }
        })
        .catch((error: unknown) => {
          console.warn('[category-suggestions] periodic check skipped', error);
        });
    };

    const schedule = (delayMs: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        run();
      }, delayMs);
    };

    schedule(CATEGORY_SUGGESTIONS_LAUNCH_DELAY_MS);

    const subscription = AppState.addEventListener('change', (state) => {
      const wasActive = active;
      active = state === 'active';
      if (!wasActive && active) schedule(CATEGORY_SUGGESTIONS_FOREGROUND_DEBOUNCE_MS);
    });

    return () => {
      if (timer) clearTimeout(timer);
      subscription.remove();
    };
  }, [queryClient, skip]);

  return null;
}
