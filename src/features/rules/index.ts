export {
  keywordFromNote,
  matchTransaction,
  matchesRule,
  validateRuleInput,
  type MatchableRule,
  type RuleMatchInput,
  type RuleValidationError,
} from './model';
export {
  listRules,
  upsertRule,
  removeRule,
  setRuleEnabled,
  touchRuleMatch,
  type RuleInput,
  type RuleListItem,
} from './repository';
export {
  useCategoryStats,
  useRemoveRule,
  useRuleSuggestion,
  useRules,
  useSetRuleEnabled,
  useUpsertRule,
} from './hooks';
export {
  getCategoryStats,
  getSuggestionCorrections,
  hitRate,
  recordCategoryOutcome,
  recordCategoryOutcomes,
  recordSuggestionCorrection,
  MAX_SUGGESTION_CORRECTIONS,
  SUGGESTION_CORRECTIONS_KEY,
  type CategoryOutcome,
  type CategoryStats,
  type SuggestionCorrectionEvent,
  type SuggestionCorrectionOrigin,
} from './stats';
export { rulesText } from './labels';
