export {
  AUTO_SELECT_MIN_SCORE,
  BASELINE_VERSION,
  BASELINE_WINDOW_DAYS,
  CANDIDATE_MIN_SCORE,
  DEFAULT_CALIBRATION,
  MAX_AUTO_SELECT_SCORE,
  MIN_AUTO_SELECT_SCORE,
  NOTE_SIGNAL_WEIGHT,
  clampAutoSelectMinScore,
  orderByScore,
  pickAutoSelect,
  recommendTransaction,
  transferDestinationScores,
  transferSourceScores,
  type Baseline,
  type BaselineRow,
  type NoteTokenEntry,
  type SuggestionCalibration,
  type TransactionSuggestion,
  type TransactionSuggestionInput,
  type TransferPairScore,
} from './model';
export {
  MAX_NOTE_TOKENS,
  amountBucketOf,
  correctionWeightKey,
  noteKeyFromNote,
  tokenizeNote,
} from './note-tokens';
export {
  buildCalibration,
  calibrateAutoSelectMinScore,
  computeAcceptanceRate,
  computeCorrectionWeights,
  discoverRuleCandidates,
  type DiscoverRuleCandidatesInput,
  type RuleCandidate,
  type RuleCandidateTx,
} from './calibration';
export {
  useDismissRuleCandidate,
  useRuleCandidates,
  useTransactionSuggestion,
  type UseTransactionSuggestionOptions,
} from './hooks';
export {
  CALIBRATION_KEY,
  DISMISSED_RULE_CANDIDATES_KEY,
  RULE_CANDIDATES_KEY,
  dismissRuleCandidate,
  emptyBaseline,
  ensureBaseline,
  getDismissedRuleCandidates,
  listRuleCandidates,
  readCalibration,
  readCachedBaseline,
  rebuildBaselineIfNeeded,
  refreshCalibration,
  refreshRuleCandidates,
  writeCalibration,
  type RuleCandidateListItem,
} from './repository';
export {
  SUGGESTIONS_QUERY_KEYS,
  runSuggestionFlywheel,
  warmSuggestionsFromCache,
  type SuggestionFlywheelResult,
} from './flywheel';
export {
  isSuggestionsDirtySince,
  markSuggestionsDirty,
  subscribeSuggestionsDirty,
  suggestionsDirtyGeneration,
} from './dirty';
export {
  CALIBRATION_DIRTY_DEBOUNCE_MS,
  CALIBRATION_FOREGROUND_DEBOUNCE_MS,
  CALIBRATION_LAUNCH_DELAY_MS,
  SuggestionCalibrationRunner,
} from './SuggestionCalibrationRunner';
