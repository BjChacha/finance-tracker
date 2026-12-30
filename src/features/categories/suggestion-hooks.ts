import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateTransactionData } from '@/features/transactions/invalidate';
import {
  dismissCategorySuggestion,
  loadActiveCategorySuggestions,
  refreshCategorySuggestionsNow,
  removeSuggestionFromStore,
} from './ai-suggestions';
import { archiveCategory, createCategory } from './repository';
import {
  CATEGORY_AI_SUGGESTIONS_QUERY_KEY,
  type CategoryAddSuggestion,
  type CategoryRemoveSuggestion,
} from './suggestion-types';

export { CATEGORY_AI_SUGGESTIONS_QUERY_KEY };

export function useCategorySuggestions() {
  return useQuery({
    queryKey: CATEGORY_AI_SUGGESTIONS_QUERY_KEY,
    queryFn: () => loadActiveCategorySuggestions(),
  });
}

export function useRefreshCategorySuggestions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => refreshCategorySuggestionsNow(),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: CATEGORY_AI_SUGGESTIONS_QUERY_KEY });
    },
  });
}

export function useAdoptAddCategorySuggestion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (suggestion: CategoryAddSuggestion) => {
      const id = await createCategory({
        name: suggestion.name,
        type: suggestion.type,
        icon: suggestion.icon,
        color: suggestion.color,
        parentId: suggestion.parentCategoryId,
      });
      await removeSuggestionFromStore(suggestion.key);
      return id;
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['categories'] }),
        qc.invalidateQueries({ queryKey: CATEGORY_AI_SUGGESTIONS_QUERY_KEY }),
        invalidateTransactionData(qc),
      ]);
    },
  });
}

export function useAdoptRemoveCategorySuggestion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (suggestion: CategoryRemoveSuggestion) => {
      await archiveCategory(suggestion.categoryId);
      await removeSuggestionFromStore(suggestion.key);
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['categories'] }),
        qc.invalidateQueries({ queryKey: CATEGORY_AI_SUGGESTIONS_QUERY_KEY }),
        invalidateTransactionData(qc),
      ]);
    },
  });
}

export function useDismissCategorySuggestion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (key: string) => {
      await dismissCategorySuggestion(key);
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: CATEGORY_AI_SUGGESTIONS_QUERY_KEY });
    },
  });
}
