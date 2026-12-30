import type { IconName } from '@/components/Icon';
import type { CategoryType } from '@/db/schema';

export const CATEGORY_AI_SUGGESTIONS_KEY = 'categories.aiSuggestions.v1';
export const CATEGORY_DISMISSED_SUGGESTIONS_KEY = 'categories.dismissedSuggestions.v1';
export const CATEGORY_AI_SUGGESTIONS_META_KEY = 'categories.aiSuggestionsMeta.v1';
export const CATEGORY_AI_SUGGESTIONS_QUERY_KEY = ['category-ai-suggestions'] as const;

export const MAX_DISMISSED_SUGGESTION_KEYS = 200;
export const SUGGESTION_PERIOD_DAYS = 90;
export const REMOVAL_WINDOW_DAYS = 180;
export const MAX_NOTE_CLUSTERS = 60;
export const MAX_ADD_SUGGESTIONS = 3;
export const MAX_REMOVE_SUGGESTIONS = 3;

export const AUTO_SUGGESTION_INTERVAL_MS = 14 * 24 * 60 * 60 * 1000;
export const SUGGESTION_FAILURE_BACKOFF_MS = 24 * 60 * 60 * 1000;
export const MIN_RECENT_TX_FOR_AUTO = 20;
export const MIN_LEDGER_TX_FOR_REMOVAL = 30;

export type NoteCluster = {
  note: string;
  count: number;
  totalYuan: number;
  currentCategory: string;
  parentCategory: string | null;
  type: 'expense' | 'income';
};

export type CategoryUsageStat = {
  id: string;
  name: string;
  type: CategoryType;
  parentId: string | null;
  parentName: string | null;
  icon: string;
  color: string;
  isPreset: boolean;
  childCount: number;
  txCount180d: number;
  totalTxCount: number;
};

export type CategoryAddSuggestion = {
  /** Dismissal key: `add:<normalizedName>` */
  key: string;
  name: string;
  type: 'expense' | 'income';
  parentCategoryId: string | null;
  parentCategoryName: string | null;
  icon: IconName;
  color: string;
  reason: string;
  sampleNotes: string[];
  txCount: number;
  totalYuan: number;
  source: 'ai';
};

export type CategoryRemoveSuggestion = {
  /** Dismissal key: `remove:<categoryId>` */
  key: string;
  categoryId: string;
  categoryName: string;
  type: CategoryType;
  parentCategoryName: string | null;
  icon: string;
  color: string;
  reason: string;
  mergeTargetId: string | null;
  mergeTargetName: string | null;
  txCount180d: number;
  totalTxCount: number;
  isPreset: boolean;
  source: 'ai' | 'offline';
};

export type CategorySuggestionsStore = {
  generatedAt: number;
  dataSignature: string;
  periodDays: number;
  additions: CategoryAddSuggestion[];
  removals: CategoryRemoveSuggestion[];
};

export type CategorySuggestionsMeta = {
  lastAttemptAt: number | null;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
};

export type CategorySuggestionsRunResult = {
  ran: boolean;
  updated: boolean;
  aiUsed: boolean;
  offlineOnly: boolean;
  failed: boolean;
  skippedReason?: 'backoff' | 'throttled' | 'insufficient_data' | 'unchanged' | 'in_flight';
  notice?: string;
  store: CategorySuggestionsStore | null;
};

export type RawTxNoteRow = {
  type: 'expense' | 'income';
  amountBaseCents: number;
  categoryId: string | null;
  note: string;
};

export function normalizeCategoryName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function addSuggestionKey(name: string): string {
  return `add:${normalizeCategoryName(name)}`;
}

export function removeSuggestionKey(categoryId: string): string {
  return `remove:${categoryId}`;
}
