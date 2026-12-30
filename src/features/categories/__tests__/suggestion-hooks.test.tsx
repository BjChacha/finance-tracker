import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { invalidateTransactionData } from '@/features/transactions/invalidate';
import {
  dismissCategorySuggestion,
  loadActiveCategorySuggestions,
  refreshCategorySuggestionsNow,
  removeSuggestionFromStore,
} from '../ai-suggestions';
import { archiveCategory, createCategory } from '../repository';
import {
  CATEGORY_AI_SUGGESTIONS_QUERY_KEY,
  useAdoptAddCategorySuggestion,
  useAdoptRemoveCategorySuggestion,
  useCategorySuggestions,
  useDismissCategorySuggestion,
  useRefreshCategorySuggestions,
} from '../suggestion-hooks';
import type {
  CategoryAddSuggestion,
  CategoryRemoveSuggestion,
  CategorySuggestionsStore,
} from '../suggestion-types';

jest.mock('../ai-suggestions', () => ({
  loadActiveCategorySuggestions: jest.fn(),
  refreshCategorySuggestionsNow: jest.fn(),
  dismissCategorySuggestion: jest.fn(),
  removeSuggestionFromStore: jest.fn(),
}));
jest.mock('../repository', () => ({
  createCategory: jest.fn(),
  archiveCategory: jest.fn(),
}));
jest.mock('@/features/transactions/invalidate', () => ({
  invalidateTransactionData: jest.fn(async () => undefined),
}));

const loadMock = jest.mocked(loadActiveCategorySuggestions);
const refreshMock = jest.mocked(refreshCategorySuggestionsNow);
const dismissMock = jest.mocked(dismissCategorySuggestion);
const removeFromStoreMock = jest.mocked(removeSuggestionFromStore);
const createCategoryMock = jest.mocked(createCategory);
const archiveCategoryMock = jest.mocked(archiveCategory);
const invalidateTxMock = jest.mocked(invalidateTransactionData);

const ADD_SUGGESTION: CategoryAddSuggestion = {
  key: 'add:咖啡店',
  name: '咖啡店',
  type: 'expense',
  parentCategoryId: 'cat-food',
  parentCategoryName: '餐饮',
  icon: 'coffee',
  color: '#F97316',
  reason: '近90天有3笔瑞幸咖啡备注，适合单独统计',
  sampleNotes: ['瑞幸', '星巴克'],
  txCount: 3,
  totalYuan: 60,
  source: 'ai',
};

const REMOVE_SUGGESTION: CategoryRemoveSuggestion = {
  key: 'remove:cat-pet',
  categoryId: 'cat-pet',
  categoryName: '宠物',
  type: 'expense',
  parentCategoryName: null,
  icon: 'cat',
  color: '#F59E0B',
  reason: '近180天 0 笔记录（历史共2笔）',
  mergeTargetId: null,
  mergeTargetName: null,
  txCount180d: 0,
  totalTxCount: 2,
  isPreset: false,
  source: 'offline',
};

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, invalidate, wrapper };
}

async function flushQueryNotifications() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  loadMock.mockResolvedValue(null);
  refreshMock.mockResolvedValue({
    ran: true,
    updated: true,
    aiUsed: false,
    offlineOnly: true,
    failed: false,
    store: null,
  });
  dismissMock.mockResolvedValue(undefined);
  removeFromStoreMock.mockResolvedValue(undefined);
  createCategoryMock.mockResolvedValue('new-cat-id');
  archiveCategoryMock.mockResolvedValue(undefined);
  invalidateTxMock.mockResolvedValue(undefined);
});

describe('分类智能建议 hooks', () => {
  it('useCategorySuggestions 查询当前仍有效的建议', async () => {
    const store: CategorySuggestionsStore = {
      generatedAt: 1,
      dataSignature: 'sig',
      periodDays: 90,
      additions: [ADD_SUGGESTION],
      removals: [REMOVE_SUGGESTION],
    };
    loadMock.mockResolvedValue(store);
    const { wrapper } = createWrapper();

    const { result } = renderHook(() => useCategorySuggestions(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(store);
    expect(loadMock).toHaveBeenCalledTimes(1);
    await flushQueryNotifications();
  });

  it('useRefreshCategorySuggestions 手动分析并刷新建议缓存', async () => {
    const { wrapper, invalidate } = createWrapper();
    const { result } = renderHook(() => useRefreshCategorySuggestions(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync();
    });

    expect(refreshMock).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: CATEGORY_AI_SUGGESTIONS_QUERY_KEY,
    });
    await flushQueryNotifications();
  });

  it('useAdoptAddCategorySuggestion 通过分类仓储新建分类并刷新缓存', async () => {
    const { client, wrapper, invalidate } = createWrapper();
    const { result } = renderHook(() => useAdoptAddCategorySuggestion(), { wrapper });

    let createdId: string | undefined;
    await act(async () => {
      createdId = await result.current.mutateAsync(ADD_SUGGESTION);
    });

    expect(createCategoryMock).toHaveBeenCalledWith({
      name: '咖啡店',
      type: 'expense',
      icon: 'coffee',
      color: '#F97316',
      parentId: 'cat-food',
    });
    expect(removeFromStoreMock).toHaveBeenCalledWith('add:咖啡店');
    expect(createdId).toBe('new-cat-id');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['categories'] });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: CATEGORY_AI_SUGGESTIONS_QUERY_KEY,
    });
    expect(invalidateTxMock).toHaveBeenCalledWith(client);
    await flushQueryNotifications();
  });

  it('useAdoptRemoveCategorySuggestion 走归档路径（不删除交易）并刷新缓存', async () => {
    const { client, wrapper, invalidate } = createWrapper();
    const { result } = renderHook(() => useAdoptRemoveCategorySuggestion(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync(REMOVE_SUGGESTION);
    });

    expect(archiveCategoryMock).toHaveBeenCalledWith('cat-pet');
    expect(removeFromStoreMock).toHaveBeenCalledWith('remove:cat-pet');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['categories'] });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: CATEGORY_AI_SUGGESTIONS_QUERY_KEY,
    });
    expect(invalidateTxMock).toHaveBeenCalledWith(client);
    await flushQueryNotifications();
  });

  it('useDismissCategorySuggestion 持久化忽略键并刷新建议', async () => {
    const { wrapper, invalidate } = createWrapper();
    const { result } = renderHook(() => useDismissCategorySuggestion(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync('add:咖啡店');
    });

    expect(dismissMock).toHaveBeenCalledWith('add:咖啡店');
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: CATEGORY_AI_SUGGESTIONS_QUERY_KEY,
    });
    await flushQueryNotifications();
  });
});
