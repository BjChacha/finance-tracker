import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { invalidateTransactionData } from '@/features/transactions/invalidate';
import { scheduleAfterFrames } from '@/lib/after-frames';
import { drainStagedEvents } from './drain';
import { invalidateCaptureQueries } from './hooks';

/**
 * Shortcut-safe background runner mounted in app/_layout.tsx:
 * - Never renders UI or opens startup modal dialogs (safe on /quick-add-transaction and
 *   /natural-language-transaction launcher flows).
 * - On Android launch & foreground resume, syncs the runtime config snapshot, nudges
 *   listener rebind if permission is granted, and drains staged events idempotently.
 */
export function PaymentCaptureRunner() {
  const qc = useQueryClient();

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const run = () => {
      void drainStagedEvents()
        .then((summary) => {
          if (summary.drainedCount > 0) {
            void invalidateCaptureQueries(qc);
          }
          if (summary.quickCommittedCount > 0) {
            void invalidateTransactionData(qc);
          }
        })
        .catch((error: unknown) => {
          console.warn('[payment-capture] background drain skipped', error);
        });
    };

    // 冷启动 drain 会在 JS 线程做同步 SQLite 读写：排到首帧之后，避免和首屏渲染抢帧；
    // 回前台仍立即执行（暂存事件晚几百毫秒落库无感知影响，通知/短信仍留在系统收件箱）。
    const cancelDeferred = scheduleAfterFrames(500, run);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') run();
    });
    return () => {
      cancelDeferred();
      sub.remove();
    };
  }, [qc]);

  return null;
}
