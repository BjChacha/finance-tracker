export {
  useCategoryTree,
  useCreateCategory,
  useUpdateCategory,
  useArchiveCategory,
} from './hooks';
export {
  CATEGORY_AI_SUGGESTIONS_QUERY_KEY,
  useCategorySuggestions,
  useRefreshCategorySuggestions,
  useAdoptAddCategorySuggestion,
  useAdoptRemoveCategorySuggestion,
  useDismissCategorySuggestion,
} from './suggestion-hooks';
export { CategorySuggestionsRunner } from './CategorySuggestionsRunner';
export { CategorySuggestionsCard } from './components/CategorySuggestionsCard';
export { listCategoryTree, createCategory, ensureAdjustmentCategory, ADJUSTMENT_CATEGORY_NAME } from './repository';
export { migrateCategoryConsolidationOnce } from './consolidation';
export type { CategoryNode, CategoryInput } from './repository';
export type {
  CategoryAddSuggestion,
  CategoryRemoveSuggestion,
  CategorySuggestionsStore,
} from './suggestion-types';
