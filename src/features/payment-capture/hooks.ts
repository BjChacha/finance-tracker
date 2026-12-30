import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateTransactionData } from '@/features/transactions/invalidate';
import { loadCaptureConfig, saveCaptureConfig } from './config';
import { commitCaptureInboxItem, drainStagedEvents, syncCaptureRuntimeConfig } from './drain';
import { getCaptureDiagnostics } from './native';
import {
  countPendingInbox,
  dismissAllPendingInbox,
  getInboxItemByIdOrStagedId,
  listCaptureMappings,
  listHistoryInbox,
  listPendingInbox,
  removeCaptureMapping,
  updateInboxStatus,
  upsertCaptureMapping,
} from './repository';
import type { CaptureConfig, CaptureInboxRow, CaptureMatchKind } from './types';

export const CAPTURE_QUERY_KEYS = {
  config: ['payment-capture', 'config'] as const,
  diagnostics: ['payment-capture', 'diagnostics'] as const,
  pending: ['payment-capture', 'pending'] as const,
  pendingCount: ['payment-capture', 'pending-count'] as const,
  history: ['payment-capture', 'history'] as const,
  mappings: ['payment-capture', 'mappings'] as const,
  item: (id: string) => ['payment-capture', 'item', id] as const,
};

export function invalidateCaptureQueries(qc: ReturnType<typeof useQueryClient>) {
  return qc.invalidateQueries({ queryKey: ['payment-capture'] });
}

export function useCaptureConfig() {
  return useQuery({
    queryKey: CAPTURE_QUERY_KEYS.config,
    queryFn: loadCaptureConfig,
  });
}

export function useUpdateCaptureConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: Partial<CaptureConfig>) => {
      const next = await saveCaptureConfig(patch);
      await syncCaptureRuntimeConfig();
      return next;
    },
    onSuccess: () => invalidateCaptureQueries(qc),
  });
}

export function useCaptureDiagnostics() {
  return useQuery({
    queryKey: CAPTURE_QUERY_KEYS.diagnostics,
    queryFn: async () => getCaptureDiagnostics(),
    staleTime: 0,
  });
}

export function usePendingCaptureInbox() {
  return useQuery({
    queryKey: CAPTURE_QUERY_KEYS.pending,
    queryFn: listPendingInbox,
  });
}

export function usePendingCaptureCount() {
  return useQuery({
    queryKey: CAPTURE_QUERY_KEYS.pendingCount,
    queryFn: countPendingInbox,
  });
}

export function useCaptureHistory(limit = 30) {
  return useQuery({
    queryKey: [...CAPTURE_QUERY_KEYS.history, limit],
    queryFn: () => listHistoryInbox(limit),
  });
}

export function useCaptureItem(id: string) {
  return useQuery({
    queryKey: CAPTURE_QUERY_KEYS.item(id),
    queryFn: () => getInboxItemByIdOrStagedId(id),
    enabled: id.length > 0,
  });
}

export function useDrainCaptureEvents() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: drainStagedEvents,
    onSuccess: async (summary) => {
      await invalidateCaptureQueries(qc);
      if (summary.quickCommittedCount > 0) {
        await invalidateTransactionData(qc);
      }
    },
  });
}

export function useConfirmCaptureItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      row,
      overrides,
    }: {
      row: CaptureInboxRow;
      overrides?: { accountId?: string; categoryId?: string; note?: string };
    }) => commitCaptureInboxItem(row, overrides),
    onSuccess: async () => {
      await Promise.all([invalidateCaptureQueries(qc), invalidateTransactionData(qc)]);
    },
  });
}

export function useDismissCaptureItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => updateInboxStatus(id, 'dismissed'),
    onSuccess: () => invalidateCaptureQueries(qc),
  });
}

export function useDismissAllPendingCaptures() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: dismissAllPendingInbox,
    onSuccess: () => invalidateCaptureQueries(qc),
  });
}

export function useCaptureMappings() {
  return useQuery({
    queryKey: CAPTURE_QUERY_KEYS.mappings,
    queryFn: listCaptureMappings,
  });
}

export function useUpsertCaptureMapping() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      matchKind: CaptureMatchKind;
      institution?: string | null;
      matchKey: string;
      accountId: string;
    }) => {
      const id = await upsertCaptureMapping(input);
      await syncCaptureRuntimeConfig();
      return id;
    },
    onSuccess: () => invalidateCaptureQueries(qc),
  });
}

export function useRemoveCaptureMapping() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await removeCaptureMapping(id);
      await syncCaptureRuntimeConfig();
    },
    onSuccess: () => invalidateCaptureQueries(qc),
  });
}
