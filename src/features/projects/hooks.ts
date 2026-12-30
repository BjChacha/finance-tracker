import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { invalidateTransactionData } from '@/features/transactions/invalidate';
import { discoverProjectClusters, type RefineProjectClustersResult } from './ai-clustering';
import { dismissClusterFingerprint } from './clustering';
import {
  archiveProject,
  assignTransactionsToProject,
  createProject,
  getProjectDetailStats,
  listProjects,
  listProjectsWithStats,
  listUnlinkedTransactions,
  updateProject,
  type ProjectInput,
} from './repository';
import { generateProjectReview, getStoredProjectReview } from './review';

const projectsRootKey = ['projects'] as const;
const statsKey = ['projects', 'stats'] as const;
const discoveryKey = ['projects', 'discovery'] as const;
const unlinkedKey = ['projects', 'unlinked'] as const;
const detailKey = (projectId: string) => ['projects', 'detail', projectId] as const;
const reviewKey = (projectId: string) => ['projects', 'review', projectId] as const;

/**
 * 项目数据变更后的集中失效：列表、聚合统计与详情。
 * 故意不失效 ['projects','discovery']：发现查询在配置了识别服务时会真实计费，
 * 归集/忽略后改为就地更新缓存，避免每次变更都重跑一遍模型。
 */
function invalidateProjectData(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: projectsRootKey, exact: true }),
    qc.invalidateQueries({ queryKey: statsKey }),
    qc.invalidateQueries({ queryKey: ['projects', 'detail'] }),
  ]);
}

/** queryKey: ['projects'] */
export function useProjects() {
  return useQuery({ queryKey: projectsRootKey, queryFn: () => listProjects() });
}

/** 含已归档；带笔数/金额/日期跨度/币种分布等聚合。queryKey: ['projects', 'stats'] */
export function useProjectsWithStats() {
  return useQuery({ queryKey: statsKey, queryFn: () => listProjectsWithStats() });
}

export function useProjectDetail(projectId: string | null | undefined) {
  return useQuery({
    queryKey: detailKey(projectId ?? ''),
    queryFn: () => getProjectDetailStats(projectId!),
    enabled: Boolean(projectId),
  });
}

export function useUnlinkedTransactions(enabled = true) {
  return useQuery({
    queryKey: unlinkedKey,
    queryFn: () => listUnlinkedTransactions(),
    enabled,
  });
}

export function useDiscoverProjectClusters(enabled = true) {
  return useQuery({
    queryKey: discoveryKey,
    queryFn: () => discoverProjectClusters(),
    enabled,
  });
}

export function useStoredProjectReview(projectId: string | null | undefined) {
  return useQuery({
    queryKey: reviewKey(projectId ?? ''),
    queryFn: () => getStoredProjectReview(projectId!),
    enabled: Boolean(projectId),
  });
}

export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProjectInput) => createProject(input),
    onSuccess: () => invalidateProjectData(qc),
  });
}

export function useUpdateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ProjectInput }) => updateProject(id, input),
    onSuccess: () => invalidateProjectData(qc),
  });
}

export function useArchiveProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => archiveProject(id),
    onSuccess: () => invalidateProjectData(qc),
  });
}

export function useAssignTransactions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ txIds, projectId }: { txIds: string[]; projectId: string | null }) =>
      assignTransactionsToProject(txIds, projectId),
    onSuccess: async (_assigned, { txIds }) => {
      const assignedIds = new Set(txIds);
      qc.setQueryData<RefineProjectClustersResult>(discoveryKey, (previous) => {
        if (!previous) return previous;
        const remaining = previous.suggestions.filter(
          (suggestion) => !suggestion.transactionIds.some((id) => assignedIds.has(id)),
        );
        return remaining.length === previous.suggestions.length
          ? previous
          : { ...previous, suggestions: remaining };
      });
      await Promise.all([
        invalidateProjectData(qc),
        qc.invalidateQueries({ queryKey: unlinkedKey }),
        invalidateTransactionData(qc),
      ]);
    },
  });
}

export function useDismissCluster() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (fingerprint: string) => dismissClusterFingerprint(fingerprint),
    onSuccess: (_dismissed, fingerprint) => {
      qc.setQueryData<RefineProjectClustersResult>(discoveryKey, (previous) =>
        previous
          ? {
              ...previous,
              suggestions: previous.suggestions.filter(
                (suggestion) => suggestion.fingerprint !== fingerprint,
              ),
            }
          : previous,
      );
    },
  });
}

export function useGenerateProjectReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) => generateProjectReview(projectId),
    onSuccess: (review, projectId) => {
      qc.setQueryData(reviewKey(projectId), review);
    },
  });
}
