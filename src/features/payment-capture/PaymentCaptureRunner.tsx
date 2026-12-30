import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { invalidateTransactionData } from '@/features/transactions/invalidate';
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

    run();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') run();
    });
    return () => sub.remove();
  }, [qc]);

  return null;
}
