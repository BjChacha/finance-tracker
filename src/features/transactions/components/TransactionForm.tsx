import {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type ForwardedRef,
} from "react";
import {
  Dimensions,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  type LayoutChangeEvent,
  type TextInput,
  View,
} from "react-native";
import { showDialog, showToast } from '@/components/dialog';
import { DatePickerDialog } from '@/components/date-picker';
import DateTimePicker from "@react-native-community/datetimepicker";
import { usePreventRemove } from "expo-router/react-navigation";
import Animated, {
	Easing,
	FadeIn,
	FadeOut,
	SlideInDown,
	SlideOutDown,
	useReducedMotion,
	useSharedValue,
	withTiming,
	type EntryAnimationsValues,
	type EntryExitAnimationFunction,
	type ExitAnimationsValues,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "@/components/Icon";
import { ScalePressable } from "@/components/motion/scale-pressable";
import { FormActionBar, type ActionBarRect } from "@/components/form/form-action-bar";
import { isTapOnSaveBar, shouldRescueMissedSaveTap } from "@/components/form/missed-save-tap";
import { scrollInputIntoView } from "@/components/form/scroll-input-into-view";
import { confirmDiscard } from "@/components/form/confirm-discard";
import { formLabels } from "@/components/form/labels";
import { SingleLineTextInput } from "@/components/single-line-text-input";
import type { TransactionType } from "@/db/schema";
import { useAccountBalances } from "@/features/accounts";
import { useCategoryTree, type CategoryNode } from "@/features/categories";
import { useProjects } from "@/features/projects";
import { predictActiveProject } from "@/features/projects/auto-tag";
import { resolveExchangeRate, useRates } from "@/features/currency";
import {
	orderByScore,
	pickAutoSelect,
	transferDestinationScores,
	transferSourceScores,
	useTransactionSuggestion,
	type TransferPairScore,
} from "@/features/suggestions";
import { amountBucketOf, noteKeyFromNote } from "@/features/suggestions/note-tokens";
import { zh } from "@/i18n/zh";
import { applyCalcInput, evalMoneyExpr } from "@/lib/calc";
import { dayjs, todayKey } from "@/lib/date";
import { resolveIconKey } from "@/lib/iconResolvers";
import {
	currencySymbol,
	formatCents,
	formatCentsWithSymbol,
	toBaseCents,
} from "@/lib/money";
import { isQuickKeypadAvailable, openKeypad } from "@/lib/quickKeypad";
import { useProgressiveMount } from "@/lib/use-progressive-mount";
import { motion, useTheme, withAlpha, type AppTheme } from "@/theme";
import { computeAmountPreview } from "../amountPreview";
import { VISIBLE_ACCOUNT_COUNT } from "../visible-accounts";
import { buildVisibleCategoryTree } from "../visible-categories";
import { AccountPickerCard } from "./AccountPickerCard";
import { CategoryPickerModal } from "./CategoryPickerModal";
import { CurrencyPickerModal } from "./CurrencyPickerModal";
import { TagChips } from "./TagChips";
import { useShakeAnimation } from "@/components/motion/use-shake-animation";
import { AmountKeypadPanel } from "./AmountKeypadPanel";
import { DateTimeSemanticCards } from "./date-time-semantic-cards";
import {
	TRANSACTION_TYPE_TABS,
	TransactionTypeSegment,
} from "./TransactionTypeSegment";
import { promptSwitchOnNegative } from "../promptSwitchOnNegative";
import { isQuickAddFormInteractive } from "../quickAddPerformance";
import {
	buildTransactionInput,
	type TransactionValidationError,
} from "../transaction-input";
import {
	animateTypeTransition,
	completeTypeTransitionState,
	createTypeTransition,
	growTypeTransition,
	TRANSACTION_TYPE_INDEX,
	type TypeTransitionState,
} from "../transaction-type-transition";
import type { TxInput } from "../repository";
import type { TransactionFormDraft } from "../transaction-draft";
import {
	keywordFromNote,
	recordCategoryOutcome,
	rulesText,
	touchRuleMatch,
	useRuleSuggestion,
	useUpsertRule,
} from "@/features/rules";
import { recordSuggestionCorrection } from "@/features/rules/stats";
import type { CategorySource } from "@/db/schema";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export type TxFormInitialValues = {
	type: TransactionType;
	/** 初始类型是否视为用户已显式指定（快捷键盘/深链显式 type）；锁定后不再自动预测类型 */
	typeLocked?: boolean;
	amount: number;
	fee: number;
	accountId: string;
	toAccountId: string | null;
	categoryId: string | null;
	projectId: string | null;
	/** 'YYYY-MM-DD'（兼容旧调用方；优先取 dateMs） */
	dateKey?: string;
	/** 编辑时携带的完整 Unix 毫秒时间戳，用以保留时间分量 */
	dateMs?: number;
	note: string;
	/** 交易标签（≤2 字短词，如「智能」）；表单只读展示并原样提交 */
	tags?: string[];
	/** 交易币种 ISO code，默认 CNY */
	currency?: string;
	/** Original rate snapshot. Preserve it while the transaction currency is unchanged. */
	exchangeRate?: number;
};

type Props = {
	/** 预填初值。快捷记账等「带预填金额的新建」必须同时显式传 mode="create"。 */
	initialValues?: Partial<TxFormInitialValues>;
	/**
	 * 嵌入式草稿快照初值（审批页内嵌表单）：挂载与会话 hydration 均优先于 initialValues，
	 * 保留金额表达式等原始文本；存在时可省略 initialValues。
	 */
	initialDraft?: TransactionFormDraft;
	/** 草稿快照上报：相关状态（含挂载/会话 hydration）变化后调用 */
	onDraftChange?: (draft: TransactionFormDraft) => void;
	/** 覆盖底部按钮文案（配合 onAction 使用） */
	actionLabel?: string;
	/** 覆盖底部无 reviewBlock 时的提示（配合 onAction 使用） */
	actionHint?: string;
	/** 提供时底部按钮点击改为调用它：不校验、不 onSubmit、不 toast */
	onAction?: () => void;
	/** create：启用分类兜底与智能推荐；edit：两者关闭。缺省按 initialValues ? 'edit' : 'create' 推断。 */
	mode?: "create" | "edit";
	/** Explicit previews never fill missing fields from history or fallback choices. */
	prefillPolicy?: "suggest" | "explicit";
	/** A review requirement outside the editor must be acknowledged before persistence. */
	saveBlockedReason?: string;
	dateSelectionRequiredMessage?: string;
	submitting?: boolean;
	onInteractive?: () => void;
	renderMode?: "summary" | "staged-editor" | "editor";
	/**
	 * Frames spent on each staged-editor step. Background prewarming keeps the default so
	 * it stays out of the way, while a user-facing launch lowers it to reach the save
	 * button sooner.
	 */
	stageFramesPerStep?: number;
	summaryValues?: {
		accountName?: string | null;
		toAccountName?: string | null;
		categoryName?: string | null;
		categoryIcon?: string | null;
		categoryColor?: string | null;
	};
	sessionKey?: string | number | null;
	onSessionHydrated?: (sessionKey: string | number) => void;
	onEditorReady?: () => void;
	/** 客户端幂等键（如快捷记账 handoffId）：重复提交返回既有记录 */
	clientTag?: string | null;
	onSubmit: (input: TxInput) => void | Promise<void>;
	onSaved?: () => void;
};

export interface TransactionFormHandle {
	/** Prepare dismiss: close any open overlay/keyboard. No longer auto-saves; returns true. */
	prepareDismiss: () => Promise<boolean>;
	/** Close any open overlay (keypad/pickers/submenu/keyboard). Returns true if one was open (and closed); false if none. */
	closeOverlaysIfAny: () => boolean;
	/** Submit current values, dismissing the keyboard without an extra tap. */
	save: () => Promise<boolean>;
}

/** 表单分类胶囊渐进挂载上限；分类已全部呈现时不显示「全部分类」入口 */
const VISIBLE_COUNT = 12;

/** 建议缺失/类型过渡帧复用的空分数（保持引用稳定，避免无谓重排） */
const EMPTY_SCORES: ReadonlyMap<string, number> = new Map();
const EMPTY_TRANSFER_PAIRS: readonly TransferPairScore[] = [];

/** 草稿日期时间解析为 Date（非法时回落当前时间），用于时间选择器初值 */
function draftDateTime(draft: TransactionFormDraft): Date {
	const parsed = dayjs(`${draft.dateText} ${draft.timeText}`);
	return parsed.isValid() ? parsed.toDate() : new Date();
}

function TransactionFormComponent(
	{
		initialValues,
		initialDraft,
		onDraftChange,
		actionLabel,
		actionHint,
		onAction,
		mode: modeProp,
		prefillPolicy = "suggest",
		saveBlockedReason,
		dateSelectionRequiredMessage,
		submitting,
		onInteractive,
		renderMode = "editor",
		stageFramesPerStep = 4,
		summaryValues,
		sessionKey = null,
		onSessionHydrated,
		onEditorReady,
		clientTag,
		onSubmit,
		onSaved,
	}: Props,
	ref: ForwardedRef<TransactionFormHandle>,
) {
	const theme = useTheme();
	const { colors } = theme;
	const insets = useSafeAreaInsets();
	const reduceMotion = useReducedMotion();
	const mode = modeProp ?? (initialValues ? "edit" : "create");
	const submissionLock = useRef(false);
	// 键盘收起吞掉保存栏点击时的补救动作：草稿模式下应走 onAction 而非校验保存
	const onActionRef = useRef(onAction);
	onActionRef.current = onAction;
	const [dateSelected, setDateSelected] = useState(
		initialDraft?.dateSelected ?? false,
	);
	const reviewBlock = saveBlockedReason ?? (!dateSelected ? dateSelectionRequiredMessage : undefined);
	const baselineRef = useRef<string | null>(null);
	// 原始交易类型/分类（仅编辑模式有意义）：切换类型切回原类型时恢复原分类。
	const originalType = initialDraft?.type ?? initialValues?.type;
	const originalCategoryId = initialDraft
		? initialDraft.categoryId
		: (initialValues?.categoryId ?? null);
	const progressiveEditorStage = useProgressiveMount(
		renderMode === "staged-editor",
		15,
		stageFramesPerStep,
	);
	const editorStage =
		renderMode === "summary"
			? 0
			: renderMode === "staged-editor"
				? progressiveEditorStage
				: 15;

	const [type, setType] = useState<TransactionType>(
		initialDraft?.type ?? initialValues?.type ?? "expense",
	);
	// 用户是否已显式指定类型（初始来自 typeLocked、编辑态或草稿快照；手动切换类型后置 true）
	const [typeTouched, setTypeTouched] = useState(
		initialDraft != null ||
			initialValues?.typeLocked === true ||
			mode === "edit",
	);
	const [typeTransition, setTypeTransition] =
		useState<TypeTransitionState | null>(null);
	const typeTransitionRef = useRef<TypeTransitionState | null>(null);
	const typeTransitionIdRef = useRef(0);
	const typePageWidthRef = useRef(0);
	const typePageHeightRef = useRef(0);
	const amountShake = useShakeAnimation();
	const typeVisualPosition = useSharedValue(
		TRANSACTION_TYPE_INDEX[initialDraft?.type ?? initialValues?.type ?? "expense"],
	);
	const [amountText, setAmountText] = useState(
		initialDraft
			? initialDraft.amountText
			: initialValues?.amount != null
				? formatCents(initialValues.amount, { grouping: false })
				: "",
	);
	const [feeText, setFeeText] = useState(
		initialDraft
			? initialDraft.feeText
			: initialValues?.fee != null && initialValues.fee > 0
				? formatCents(initialValues.fee, { grouping: false })
				: "",
	);
	const [accountId, setAccountId] = useState<string | null>(
		initialDraft
			? initialDraft.accountId
			: (initialValues?.accountId ?? null),
	);
	const [toAccountId, setToAccountId] = useState<string | null>(
		initialDraft
			? initialDraft.toAccountId
			: (initialValues?.toAccountId ?? null),
	);
	const [sourceAccountExpanded, setSourceAccountExpanded] = useState(false);
	const [sourceAccountQuery, setSourceAccountQuery] = useState("");
	const [destAccountExpanded, setDestAccountExpanded] = useState(false);
	const [destAccountQuery, setDestAccountQuery] = useState("");
	const resetAccountPickers = useCallback(() => {
		setSourceAccountExpanded(false);
		setSourceAccountQuery("");
		setDestAccountExpanded(false);
		setDestAccountQuery("");
	}, []);
	const [categoryId, setCategoryId] = useState<string | null>(
		initialDraft
			? initialDraft.categoryId
			: (initialValues?.categoryId ?? null),
	);
	const [projectId, setProjectId] = useState<string | null>(
		initialDraft
			? initialDraft.projectId
			: (initialValues?.projectId ?? null),
	);
	const [projectTouched, setProjectTouched] = useState(
		initialDraft
			? initialDraft.projectId != null
			: initialValues?.projectId != null,
	);
	const autoProjectIdRef = useRef<string | null>(null);
	const [dateText, setDateText] = useState(() => {
		if (initialDraft) return initialDraft.dateText;
		if (initialValues?.dateMs != null)
			return dayjs(initialValues.dateMs).format("YYYY-MM-DD");
		return initialValues?.dateKey ?? todayKey();
	});
	const [timeText, setTimeText] = useState(() => {
		if (initialDraft) return initialDraft.timeText;
		return initialValues?.dateMs != null
			? dayjs(initialValues.dateMs).format("HH:mm")
			: dayjs().format("HH:mm");
	});
	const [datePickerOpen, setDatePickerOpen] = useState(false);
	const [timePickerOpen, setTimePickerOpen] = useState(false);
	const [tempTime, setTempTime] = useState<Date>(() =>
		initialDraft ? draftDateTime(initialDraft) : new Date(),
	);
	const [note, setNote] = useState(
		initialDraft ? initialDraft.note : (initialValues?.note ?? ""),
	);
	// 标签是交易的既有属性（如「智能」表示一句话识别生成），表单不提供编辑，原样带回去。
	const [tags, setTags] = useState<string[]>(
		initialDraft ? initialDraft.tags : (initialValues?.tags ?? []),
	);
	const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
	const [submenu, setSubmenu] = useState<{
		node: CategoryNode;
		x: number;
		y: number;
	} | null>(null);
	const badgeRefs = useRef<Record<string, View | null>>({});
	// Progressive mounting fades individual blocks; type changes slide the keyed page shell.
	// Track whether the type changed because later stages no longer know the first render source.
	const typeSwitchedRef = useRef(false);
	const replaceAmountOnNextNumericRef = useRef(false);
	// The native keypad's OK sits exactly where the form's save button appears once the
	// keypad closes (no exit animation). A habitual second tap would therefore submit the
	// form and exit the quick-add flow; ignore save taps for a beat after a keypad close.
	const nativeKeypadClosedAtRef = useRef(0);
	const [keypadVisible, setKeypadVisible] = useState(
		Platform.OS !== "android" && !initialValues && !initialDraft,
	);
	// 交易币种（默认 CNY）+ 币种选择器开关
	const [currency, setCurrency] = useState(
		initialDraft ? initialDraft.currency : (initialValues?.currency ?? "CNY"),
	);
	const [currencyPickerOpen, setCurrencyPickerOpen] = useState(false);
	const [keyboardVisible, setKeyboardVisible] = useState(false);
	const [keyboardHeight, setKeyboardHeight] = useState(0);
	const scrollYRef = useRef(0);
	const noteInputRef = useRef<TextInput>(null);
	const feeInputRef = useRef<TextInput>(null);
	const activeInputRef = useRef<TextInput | null>(null);
	// 智能分类推荐:金额确认快照 + 用户手动选过分类的标记(手动选过后不再自动改选)
	const [confirmedAmountCents, setConfirmedAmountCents] = useState<
		number | null
	>(null);
	const [categoryTouched, setCategoryTouched] = useState(
		initialDraft
			? initialDraft.categoryId != null
			: initialValues?.categoryId != null,
	);
	// 当前分类的来源（用于 categorySource 统计与规则提示条）：
	// nl=一句话识别回填、rule=自动规则、suggestion=统计建议、manual=手选/兜底。
	const isNaturalLanguagePrefill =
		initialValues?.categoryId != null &&
		typeof clientTag === "string" &&
		clientTag.startsWith("natural-language:");
	const [categoryOrigin, setCategoryOrigin] = useState<CategorySource | null>(
		() =>
			initialDraft
				? initialDraft.categorySource
				: initialValues?.categoryId != null
					? isNaturalLanguagePrefill
						? "nl"
						: "manual"
					: null,
	);
	// 统计建议是否在本会话自动选中过分类（保存时上报采纳率；切类型/回填时重置）
	const suggestionOfferedRef = useRef(false);
	// 最近一次规则预填命中的规则 id（保存时累加命中数；note 改后规则换发也能对上）
	const appliedRuleIdRef = useRef<string | null>(null);
	// 最近一次自动给出的分类预测（规则 / 统计建议 / 一句话识别），保存时写纠偏事件
	const predictionRef = useRef<{
		origin: "rule" | "suggestion" | "nl";
		categoryId: string;
	} | null>(
		isNaturalLanguagePrefill && initialValues?.categoryId
			? { origin: "nl", categoryId: initialValues.categoryId }
			: null,
	);
	const [accountTouched, setAccountTouched] = useState(
		initialDraft
			? initialDraft.accountId != null || initialDraft.toAccountId != null
			: initialValues?.accountId != null || initialValues?.toAccountId != null,
	);
	// 转入账户是否手选（转账时转出手选后仍可自动预测转入，反之亦然）
	const [toAccountTouched, setToAccountTouched] = useState(
		initialDraft
			? initialDraft.toAccountId != null
			: initialValues?.toAccountId != null,
	);
	const scrollRef = useRef<ScrollView>(null);
	const hydratedSessionKeyRef = useRef<string | number | null>(null);
	const reportedSessionKeyRef = useRef<string | number | null>(null);
	const [hydratedSessionKey, setHydratedSessionKey] = useState<
		string | number | null
	>(null);
	const editorReadyReportedRef = useRef(false);
	const completeTypeTransition = useCallback((transitionId: number) => {
		const current = typeTransitionRef.current;
		const next = completeTypeTransitionState(current, transitionId);
		if (next === current) return;
		typeTransitionRef.current = next;
		setTypeTransition(next);
	}, []);
	const handleTypePageLayout = useCallback((event: LayoutChangeEvent) => {
		const { width, height } = event.nativeEvent.layout;
		if (width > 0) typePageWidthRef.current = width;
		if (height > 0) typePageHeightRef.current = height;
		const current = typeTransitionRef.current;
		if (!current || height <= current.minHeight) return;
		const next = growTypeTransition(current, height);
		if (next === current) return;
		typeTransitionRef.current = next;
		setTypeTransition((previous) =>
			previous?.id === next.id ? next : previous,
		);
	}, []);

	useLayoutEffect(() => {
		if (sessionKey === null || hydratedSessionKeyRef.current === sessionKey)
			return;
		hydratedSessionKeyRef.current = sessionKey;
		baselineRef.current = null;
		reportedSessionKeyRef.current = null;
		const draft = initialDraft;
		const nextDate = draft
			? draftDateTime(draft)
			: initialValues?.dateMs != null
				? dayjs(initialValues.dateMs).toDate()
				: dayjs(initialValues?.dateKey ?? todayKey(), "YYYY-MM-DD").toDate();
		const nextType = draft?.type ?? initialValues?.type ?? "expense";
		typeTransitionIdRef.current += 1;
		typeTransitionRef.current = null;
		setTypeTransition(null);
		typeVisualPosition.set(TRANSACTION_TYPE_INDEX[nextType]);
		setType(nextType);
		setTypeTouched(
			draft != null ||
				initialValues?.typeLocked === true ||
				mode === "edit",
		);
		setAmountText(
			draft
				? draft.amountText
				: initialValues?.amount != null
					? formatCents(initialValues.amount, { grouping: false })
					: "",
		);
		setFeeText(
			draft
				? draft.feeText
				: initialValues?.fee != null && initialValues.fee > 0
					? formatCents(initialValues.fee, { grouping: false })
					: "",
		);
		setAccountId(
			draft ? draft.accountId : (initialValues?.accountId ?? null),
		);
		setToAccountId(
			draft ? draft.toAccountId : (initialValues?.toAccountId ?? null),
		);
		setCategoryId(
			draft ? draft.categoryId : (initialValues?.categoryId ?? null),
		);
		setProjectId(
			draft ? draft.projectId : (initialValues?.projectId ?? null),
		);
		setProjectTouched(
			draft ? draft.projectId != null : initialValues?.projectId != null,
		);
		autoProjectIdRef.current = null;
		setDateText(
			draft ? draft.dateText : dayjs(nextDate).format("YYYY-MM-DD"),
		);
		setDateSelected(draft ? draft.dateSelected : false);
		setTimeText(
			draft
				? draft.timeText
				: initialValues?.dateMs != null
					? dayjs(nextDate).format("HH:mm")
					: dayjs().format("HH:mm"),
		);
		setTempTime(nextDate);
		setNote(draft ? draft.note : (initialValues?.note ?? ""));
		setTags(draft ? draft.tags : (initialValues?.tags ?? []));
		setCurrency(
			draft ? draft.currency : (initialValues?.currency ?? "CNY"),
		);
		setDatePickerOpen(false);
		setTimePickerOpen(false);
		setCategoryPickerOpen(false);
		setCurrencyPickerOpen(false);
		setSubmenu(null);
		setKeypadVisible(false);
		setKeyboardVisible(false);
		setConfirmedAmountCents(null);
		setCategoryTouched(
			draft
				? draft.categoryId != null
				: initialValues?.categoryId != null,
		);
		setCategoryOrigin(
			draft
				? draft.categorySource
				: initialValues?.categoryId != null
					? initialValues?.categoryId != null &&
					  typeof clientTag === "string" &&
					  clientTag.startsWith("natural-language:")
						? "nl"
						: "manual"
					: null,
		);
		suggestionOfferedRef.current = false;
		appliedRuleIdRef.current = null;
		predictionRef.current = draft
			? draft.categorySource === "nl" && draft.categoryId
				? { origin: "nl", categoryId: draft.categoryId }
				: null
			: initialValues?.categoryId != null &&
				  typeof clientTag === "string" &&
				  clientTag.startsWith("natural-language:")
				? { origin: "nl", categoryId: initialValues.categoryId }
				: null;
		setAccountTouched(
			draft
				? draft.accountId != null || draft.toAccountId != null
				: initialValues?.accountId != null || initialValues?.toAccountId != null,
		);
		setToAccountTouched(
			draft
				? draft.toAccountId != null
				: initialValues?.toAccountId != null,
		);
		resetAccountPickers();
		replaceAmountOnNextNumericRef.current = false;
		Keyboard.dismiss();
		scrollRef.current?.scrollTo({ y: 0, animated: false });
		setHydratedSessionKey(sessionKey);
	}, [initialDraft, initialValues, sessionKey]);

	useLayoutEffect(() => {
		if (
			sessionKey === null ||
			hydratedSessionKey !== sessionKey ||
			reportedSessionKeyRef.current === sessionKey
		) {
			return;
		}
		reportedSessionKeyRef.current = sessionKey;
		onSessionHydrated?.(sessionKey);
	}, [hydratedSessionKey, onSessionHydrated, sessionKey]);

	useLayoutEffect(() => {
		if (editorStage < 15 || editorReadyReportedRef.current) return;
		editorReadyReportedRef.current = true;
		onEditorReady?.();
	}, [editorStage, onEditorReady]);

	// 草稿快照：相关状态变化（含日期/时间选择、dateSelected、分类来源）后上报；
	// 首次 mount / session hydration 后也会触发一次。
	const draftSnapshot = useMemo<TransactionFormDraft>(
		() => ({
			type,
			amountText,
			feeText,
			accountId,
			toAccountId,
			categoryId,
			projectId,
			dateText,
			timeText,
			dateSelected,
			note,
			tags,
			currency,
			categorySource: categoryOrigin,
		}),
		[
			type,
			amountText,
			feeText,
			accountId,
			toAccountId,
			categoryId,
			projectId,
			dateText,
			timeText,
			dateSelected,
			note,
			tags,
			currency,
			categoryOrigin,
		],
	);
	const onDraftChangeRef = useRef(onDraftChange);
	onDraftChangeRef.current = onDraftChange;
	useEffect(() => {
		onDraftChangeRef.current?.(draftSnapshot);
	}, [draftSnapshot]);

	// 小键盘/币种选择器弹出时，返回键（硬件返回 / header 返回 / modal 滑动）仅收起当前弹层；收起后恢复默认返回。
	usePreventRemove(keypadVisible || currencyPickerOpen, () => {
		setKeypadVisible(false);
		setCurrencyPickerOpen(false);
	});

	const accountsQuery = useAccountBalances();
	const projectsQuery = useProjects();
	const categoryType = type;
	const categoryQuery = useCategoryTree(categoryType);
	const ratesQuery = useRates();
	const accounts = accountsQuery.data ?? [];
	const projects = projectsQuery.data ?? [];
	const categoryTree = categoryQuery.data ?? [];
	const ratesCache = ratesQuery.data;
	// 创建模式下按活跃项目做确定性预选（日期落在项目周期 / 备注含项目名）；
	// 用户手动点选过项目（含「无」）后不再自动覆盖。
	useEffect(() => {
		if (mode !== "create" || projectTouched) return;
		const predicted = predictActiveProject(projects, {
			dateKey: dateText,
			currency,
			note,
		});
		const nextId = predicted?.id ?? null;
		if (nextId === projectId) {
			autoProjectIdRef.current = nextId;
			return;
		}
		if (projectId !== null && projectId !== autoProjectIdRef.current) return;
		autoProjectIdRef.current = nextId;
		setProjectId(nextId);
	}, [mode, projectTouched, projects, dateText, currency, note, projectId]);
	const [formLaidOut, setFormLaidOut] = useState(false);
	const interactiveReported = useRef(false);
	const formInteractive = isQuickAddFormInteractive({
		formLaidOut: formLaidOut && (sessionKey === null || hydratedSessionKey === sessionKey),
		accountsFetched: accountsQuery.isFetched,
		projectsFetched: projectsQuery.isFetched,
		categoriesFetched: categoryQuery.isFetched,
		ratesFetched: ratesQuery.isFetched,
	});

	const rescueMissedSaveTap = useCallback(() => {
		if (saveDismissedKeyboardRef.current) {
			saveDismissedKeyboardRef.current = false;
			saveBarRectRef.current = null;
			return;
		}
		const rect = saveBarRectRef.current;
		saveBarRectRef.current = null;
		const touch = lastTouchRef.current;
		lastTouchRef.current = null;
		const action = onActionRef.current;
		if (
			!rect ||
			!touch ||
			!shouldRescueMissedSaveTap({
				hasAction: action !== undefined,
				canSave: canSaveRef.current,
				typeTransitioning: typeTransitionRef.current !== null,
			})
		) {
			return;
		}
		rootRef.current?.measureInWindow((rootX, rootY) => {
			if (!isTapOnSaveBar(touch, rect, { x: rootX, y: rootY }, Date.now())) return;
			if (action) action();
			else void handleSaveRef.current();
		});
	}, []);

	useEffect(() => {
		const showSubscription = Keyboard.addListener("keyboardDidShow", (e) => {
			setKeyboardVisible(true);
			setKeyboardHeight(e.endCoordinates.height);
		});
		const hideSubscription = Keyboard.addListener("keyboardDidHide", () => {
			setKeyboardVisible(false);
			setKeyboardHeight(0);
			rescueMissedSaveTap();
		});
		return () => {
			showSubscription.remove();
			hideSubscription.remove();
		};
	}, [rescueMissedSaveTap]);

	const revealFocusedInput = useCallback(() => {
		if (!Keyboard.isVisible()) return;
		scrollInputIntoView(scrollRef.current, activeInputRef.current, scrollYRef.current, !reduceMotion);
	}, [reduceMotion]);

	const handleInlineInputFocus = useCallback(
		(input: TextInput | null) => {
			setKeypadVisible(false);
			activeInputRef.current = input;
			revealFocusedInput();
		},
		[revealFocusedInput],
	);

	useEffect(() => {
		if (!onInteractive || interactiveReported.current || !formInteractive)
			return;
		const frame = requestAnimationFrame(() => {
			if (interactiveReported.current) return;
			interactiveReported.current = true;
			onInteractive();
		});
		return () => cancelAnimationFrame(frame);
	}, [formInteractive, onInteractive]);

	// 类型/账户的自动应用仅新建启用（编辑保留原始类型与账户）；
	// 分类推荐/自动规则/「其他」兜底按 prefillPolicy 启用（编辑切换类型后仍可预测分类）。
	const suggestEnabled = prefillPolicy === "suggest" && mode === "create";
	const categorySuggestEnabled = prefillPolicy === "suggest";
	const validAccountIds = useMemo(
		() => new Set(accounts.map((account) => account.id)),
		[accounts],
	);
	// 允许推荐命中的分类 = 当前类型分类树的所有节点（父 + 子），过滤归档/已删除目标
	const allowedCategoryIds = useMemo(() => {
		const ids = new Set<string>();
		for (const node of categoryTree) {
			ids.add(node.id);
			for (const child of node.children) ids.add(child.id);
		}
		return ids;
	}, [categoryTree]);
	const amountBaseCents =
		confirmedAmountCents != null && confirmedAmountCents > 0
			? toBaseCents(
					confirmedAmountCents,
					resolveExchangeRate(currency, ratesCache?.rates),
				)
			: null;
	// fixed 字段语义：undefined = 未固定（可预测）；null = 显式固定为空。
	// 仅在用户真正手选过对应字段时才传入，避免把「未手选」误传为固定空值。
	// 转账转入只有在用户确实手选了转入账户时才固定，否则保持可预测。
	const fixedAccountId =
		accountTouched && accountId != null ? accountId : undefined;
	const fixedToAccountId =
		type === "transfer" && toAccountTouched && toAccountId != null
			? toAccountId
			: undefined;
	// 类型未定（新建且用户未手选类型）时不要用当前默认类型的分类树过滤，
	// 否则收入/转账身份组会被过滤掉，类型永远无法被预测。
	const baseAllowedCategoryIds = typeTouched ? allowedCategoryIds : undefined;
	const suggestionNote = note.trim() || undefined;
	const baseSuggestion = useTransactionSuggestion({
		type: suggestEnabled && !typeTouched ? null : type,
		fixed: {
			categoryId: categoryTouched ? categoryId : undefined,
			accountId: fixedAccountId,
			toAccountId: fixedToAccountId,
		},
		amountBaseCents,
		currency,
		note: suggestionNote,
		allowedCategoryIds: baseAllowedCategoryIds,
		allowedAccountIds: validAccountIds,
		enabled: categorySuggestEnabled,
	});
	// 类型已稳定：未启用分类建议、用户已手选/锁定类型、尚无建议，或基础建议类型与当前类型一致
	const typeSettled =
		!categorySuggestEnabled ||
		typeTouched ||
		baseSuggestion === null ||
		baseSuggestion.type === type;
	// 自动规则（确定性）优先于统计建议：金额/备注变化即重算，仅未手选分类时预填。
	// 金额未确认（null）时按「不限金额」匹配，让备注关键词规则先工作起来。
	// 规则依赖当前类型：等类型预测稳定后再启用，避免拿未切换前的类型误匹配。
	const rulePick = useRuleSuggestion({
		type,
		amountCents: confirmedAmountCents,
		note,
		enabled: categorySuggestEnabled && typeSettled,
	});
	// 第二次调用让账户/分类推荐条件化于规则分类（共享 react-query 缓存）；
	// 类型稳定后才用当前分类树过滤（此前同 baseSuggestion，保持跨类型预测能力）。
	const suggestion = useTransactionSuggestion({
		type: suggestEnabled && !typeTouched ? null : type,
		fixed: {
			categoryId: categoryTouched ? categoryId : rulePick?.categoryId ?? undefined,
			accountId: fixedAccountId,
			toAccountId: fixedToAccountId,
		},
		amountBaseCents,
		currency,
		note: suggestionNote,
		allowedCategoryIds: typeSettled ? allowedCategoryIds : undefined,
		allowedAccountIds: validAccountIds,
		enabled: categorySuggestEnabled,
	});
	const createRule = useUpsertRule();
	// 分类栏固定顺序（不随智能推荐/编辑态重排）；智能预选仅高亮，选中分类
	// 不在前缀内时由 visibleTree 末位替换保证可见。
	const selectedCategory = useMemo(() => {
		for (const node of categoryTree) {
			if (node.id === categoryId) return node;
			const child = node.children.find(
				(candidate) => candidate.id === categoryId,
			);
			if (child) return child;
		}
		return null;
	}, [categoryId, categoryTree]);
	// 建议结果只在类型一致且自动应用启用（新建）时参与排序；
	// 类型过渡帧/编辑态用空分数，避免旧类型或编辑态分数驱动页面
	const scoreSuggestion =
		suggestEnabled && suggestion?.type === type ? suggestion : null;
	const accountScores = scoreSuggestion ? scoreSuggestion.accountScores : EMPTY_SCORES;
	const transferPairs = scoreSuggestion
		? scoreSuggestion.transferPairs
		: EMPTY_TRANSFER_PAIRS;
	const sourceAccountScores = useMemo(
		() =>
			type === "transfer" ? transferSourceScores(transferPairs) : accountScores,
		[type, transferPairs, accountScores],
	);
	const orderedAccounts = useMemo(
		() => orderByScore(accounts, sourceAccountScores),
		[accounts, sourceAccountScores],
	);
	// 首用兜底 accounts[0] 只在无历史/无推荐时体现，有推荐时不被它抢先
	const effectiveAccountId =
		accountId ??
		(prefillPolicy === "suggest" && !suggestion?.accountId
			? (accounts[0]?.id ?? null)
			: null);
	const destinationAccountScores = useMemo(
		() => transferDestinationScores(transferPairs, effectiveAccountId),
		[transferPairs, effectiveAccountId],
	);
	const orderedDestinationAccounts = useMemo(
		() =>
			orderByScore(
				accounts.filter((account) => account.id !== effectiveAccountId),
				destinationAccountScores,
			),
		[accounts, effectiveAccountId, destinationAccountScores],
	);

	// 键盘收起即视为金额确认(OK / 遮罩 / 返回键 / 切换到其他输入框皆覆盖);只收正数
	useEffect(() => {
		if (keypadVisible) return;
		const cents = evalMoneyExpr(amountText);
		setConfirmedAmountCents(cents !== null && cents > 0 ? cents : null);
	}, [keypadVisible, amountText]);

	// 类型预测：用户尚未显式指定类型、且未手选过分类/账户时按统计建议自动切换
	// （走与手动切换相同的重置逻辑，但不标记 typeTouched）；
	// typeSource==='none' 表示无历史，保留默认 expense 不切换。
	useEffect(() => {
		if (!suggestEnabled || typeTouched || categoryTouched || accountTouched || toAccountTouched) return;
		if (!suggestion) return;
		if (suggestion.type === type) return;
		if (suggestion.typeSource === "none") return;
		applyTypeSwitch(suggestion.type, { touched: false });
	}, [
		suggestEnabled,
		typeTouched,
		categoryTouched,
		accountTouched,
		toAccountTouched,
		suggestion,
		type,
	]);

	// 记一笔默认选一个分类：优先「其他支出/收入」兜底，否则首个。新建与编辑均生效
	// （编辑切换类型后 categoryId 清空时，由此兜底再叠加智能推荐预测）。
	useEffect(() => {
		if (
			prefillPolicy === "suggest" &&
			(mode === "create" || mode === "edit") &&
			categoryId === null &&
			categoryTree.length > 0
		) {
			const fallback =
				categoryTree.find((c) => c.name.startsWith("其他")) ?? categoryTree[0];
			setCategoryId(fallback.id);
			setCategoryOrigin("manual");
		}
	}, [mode, prefillPolicy, categoryId, categoryTree]);

	// 自动规则预填：确定性命中直接选中并标记来源；手选过（categoryTouched）不覆盖。
	// 声明在兜底 effect 之后、建议预选之前：同帧触发时 规则 > 建议 > 兜底「其他」。
	useEffect(() => {
		if (!categorySuggestEnabled || !typeSettled || categoryTouched) return;
		if (!rulePick) return;
		setCategoryId(rulePick.categoryId);
		setCategoryOrigin("rule");
		appliedRuleIdRef.current = rulePick.id;
		predictionRef.current = { origin: "rule", categoryId: rulePick.categoryId };
	}, [categorySuggestEnabled, typeSettled, categoryTouched, rulePick]);

	// 静默预选最高分分类(含展开子分类);无命中或手动选过时不动,保留上方「其他」兜底。
	// 规则已命中时不参与（规则优先级更高）。
	// 必须声明在兜底 effect 之后:类型切换清空 categoryId 时,两者同帧触发,预选需后执行以覆盖兜底。
	useEffect(() => {
		if (
			!categorySuggestEnabled ||
			!typeSettled ||
			categoryTouched ||
			rulePick ||
			!suggestion
		) {
			return;
		}
		const pick = pickAutoSelect(
			categoryTree,
			suggestion.categoryScores,
			suggestion.autoSelectMinScore,
		);
		if (!pick) return;
		setCategoryId(pick.categoryId);
		setCategoryOrigin("suggestion");
		suggestionOfferedRef.current = true;
		predictionRef.current = { origin: "suggestion", categoryId: pick.categoryId };
	}, [
		categorySuggestEnabled,
		typeSettled,
		categoryTouched,
		categoryTree,
		suggestion,
		rulePick,
	]);

	useEffect(() => {
		if (!suggestEnabled || !suggestion || !typeSettled) return;
		if (type === "transfer") {
			const source = suggestion.accountId;
			const destination = suggestion.toAccountId;
			if (!accountTouched) {
				// 转出未手选：成对应用（转入已手选时保留手选值，仅预测转出）
				const resolvedDestination = toAccountTouched ? toAccountId : destination;
				if (
					!source ||
					!resolvedDestination ||
					source === resolvedDestination
				) {
					return;
				}
				if (
					!validAccountIds.has(source) ||
					!validAccountIds.has(resolvedDestination)
				) {
					return;
				}
				setAccountId(source);
				if (!toAccountTouched) setToAccountId(resolvedDestination);
				return;
			}
			// 转出账户已手选时仍可预测转入账户（手选过转入则不再覆盖）
			if (
				!toAccountTouched &&
				destination &&
				destination !== accountId &&
				validAccountIds.has(destination)
			) {
				setToAccountId(destination);
			}
			return;
		}
		if (accountTouched) return;

		if (
			suggestion.accountId &&
			validAccountIds.has(suggestion.accountId)
		) {
			setAccountId(suggestion.accountId);
		}
	}, [
		suggestEnabled,
		accountTouched,
		toAccountTouched,
		accountId,
		toAccountId,
		type,
		suggestion,
		typeSettled,
		validAccountIds,
	]);

	const typeColor =
		type === "expense"
			? colors.expense
			: type === "income"
				? colors.income
				: colors.transfer;
	const selectedAccount =
		accounts.find((account) => account.id === effectiveAccountId) ?? null;
	const selectedDestinationAccount =
		accounts.find((account) => account.id === toAccountId) ?? null;
	const typeLabel =
		TRANSACTION_TYPE_TABS.find((tab) => tab.key === type)?.label ?? type;

	// 外币时按汇率缓存折算到本位币（CNY 视作 1.0；汇率缺失/非法时回退 1.0）
	// 编辑态保留原交易汇率快照（币种未变时优先原值）。
	const originalCurrency = initialValues?.currency ?? "CNY";
	const originalExchangeRate = initialValues?.exchangeRate;
	const exchangeRateScaled =
		mode === "edit" &&
		currency === originalCurrency &&
		Number.isSafeInteger(originalExchangeRate) &&
		(originalExchangeRate as number) > 0
			? (originalExchangeRate as number)
			: resolveExchangeRate(currency, ratesCache?.rates);
	const { opPreview: preview, baseCents: basePreview } = computeAmountPreview(
		amountText,
		currency,
		exchangeRateScaled,
	);
	const inputResult = useMemo(
		() =>
			buildTransactionInput({
				type,
				amountText,
				feeText,
				accountId: effectiveAccountId,
				toAccountId,
				categoryId,
				projectId,
				dateText,
				timeText,
				note,
				tags,
				currency,
				exchangeRate: exchangeRateScaled,
				clientTag,
			}),
		[
			amountText,
			categoryId,
			clientTag,
			currency,
			dateText,
			effectiveAccountId,
			exchangeRateScaled,
			feeText,
			note,
			projectId,
			tags,
			timeText,
			toAccountId,
			type,
		],
	);
	const canSave = inputResult.input !== null && !reviewBlock;
	// 保存栏防「点击被键盘收起吞掉」：键盘弹出时用户点保存，若保存栏位置正在重排
	// （窗口缩放 / 高度 0.82 的 sheet 重算 / 键盘高度变化），这一下可能落到 ScrollView
	// 的空白处——RN 只收起键盘、不触发 onPress，等布局回到原位点击已经落空。
	// 这里记下手指按下的位置与保存栏在键盘弹出期间的窗口坐标，键盘随后收起且不是
	// 保存流程自己触发的，就视为一次保存点击。
	const rootRef = useRef<View>(null);
	const canSaveRef = useRef(canSave);
	canSaveRef.current = canSave;
	const handleSaveRef = useRef<() => Promise<void>>(async () => {});
	const lastTouchRef = useRef<{ x: number; y: number; at: number } | null>(null);
	const saveBarRectRef = useRef<ActionBarRect | null>(null);
	const saveDismissedKeyboardRef = useRef(false);
	const snapshot = JSON.stringify([type, amountText, feeText, accountId, toAccountId, categoryId, projectId, dateText, timeText, note, currency]);
	useLayoutEffect(() => {
		if (sessionKey !== null && hydratedSessionKey !== sessionKey) return;
		if (baselineRef.current === null) baselineRef.current = snapshot;
	}, [hydratedSessionKey, sessionKey, snapshot]);
	const dirty = baselineRef.current !== null && baselineRef.current !== snapshot;
	const validationMessage = inputResult.input ? undefined : {
		invalidAmount: zh.txList.invalidAmount,
		needAccount: zh.txList.needAccount,
		needCategory: zh.txList.needCategory,
		sameAccount: zh.txList.sameAccount,
		invalidFee: zh.txList.invalidFee,
		invalidDate: zh.txList.invalidDate,
	}[inputResult.error];
	// 关闭所有弹层（键盘/各类选择器/子菜单/软键盘）；返回 true 表示有关闭。供返回/保存按钮协调。
	const closeOverlaysIfAny = useCallback((): boolean => {
		if (
			keypadVisible ||
			currencyPickerOpen ||
			datePickerOpen ||
			timePickerOpen ||
			categoryPickerOpen ||
			submenu
		) {
			setKeypadVisible(false);
			setCurrencyPickerOpen(false);
			setDatePickerOpen(false);
			setTimePickerOpen(false);
			setCategoryPickerOpen(false);
			setSubmenu(null);
			return true;
		}
		if (keyboardVisible) {
			Keyboard.dismiss();
			return true;
		}
		return false;
	}, [
		categoryPickerOpen,
		currencyPickerOpen,
		datePickerOpen,
		keyboardVisible,
		keypadVisible,
		submenu,
		timePickerOpen,
	]);

	const styles = useMemo(() => makeStyles(theme), [theme]);
	const mountedCategoryCount =
		editorStage < 2 ? 0 : Math.min(VISIBLE_COUNT, (editorStage - 1) * 2);
	// 固定顺序取前缀；选中分类（父或子）所属顶级节点不在前缀内时替换末位，
	// 被顶掉的那个分类仍可从「全部分类」中选取。
	const visibleTree = useMemo(
		() => buildVisibleCategoryTree(categoryTree, mountedCategoryCount, categoryId),
		[categoryTree, mountedCategoryCount, categoryId],
	);
	const mountedAccountCount =
		type === "transfer"
			? Math.min(
					orderedAccounts.length,
					VISIBLE_ACCOUNT_COUNT,
					Math.max(0, editorStage - 4) * 2,
				)
			: editorStage < 9
				? 0
				: Math.min(
						orderedAccounts.length,
						VISIBLE_ACCOUNT_COUNT,
						(editorStage - 8) * 2,
					);
	const mountedDestinationAccountCount =
		editorStage < 8
			? 0
			: Math.min(
					orderedDestinationAccounts.length,
					VISIBLE_ACCOUNT_COUNT,
					(editorStage - 7) * 2,
				);
	const categoryAllStage = type === "transfer" ? 5 : 8;
	const accountAllStage = type === "transfer" ? 6 : 10;
	const destinationAccountAllStage = 9;
	const dateStage = 12;
	const noteStage = 13;
	const projectStage = 14;
	const saveStage = 15;

	function applyTypeSwitch(
		next: TransactionType,
		{ touched = true }: { touched?: boolean } = {},
	) {
		// 用户手动切换（默认）置 typeTouched；预测自动切换传 touched:false，仍允许后续跟随金额重预测
		if (touched) setTypeTouched(true);
		setType(next);
		setAccountTouched(false);
		setToAccountTouched(false);
		resetAccountPickers();
		if (next !== "transfer") setToAccountId(null);

		// 编辑模式切回原始类型：恢复原分类并锁定，防止智能推荐覆盖；
		// 否则清空让兜底+智能推荐预测（同新建逻辑）。
		if (mode === "edit" && next === originalType && originalCategoryId) {
			setCategoryId(originalCategoryId);
			setCategoryTouched(true);
			setCategoryOrigin("manual");
		} else {
			setCategoryId(null);
			setCategoryTouched(false);
			setCategoryOrigin(null);
		}
		suggestionOfferedRef.current = false;
		appliedRuleIdRef.current = null;
		predictionRef.current = null;
	}

	function switchType(next: TransactionType) {
		if (next === type) {
			if (typeTransitionRef.current?.phase === "preparing") {
				typeTransitionIdRef.current += 1;
				typeTransitionRef.current = null;
				setTypeTransition(null);
				typeVisualPosition.set(TRANSACTION_TYPE_INDEX[type]);
			}
			return;
		}

		typeSwitchedRef.current = true;
		setTypeTouched(true);
		const transitionId = typeTransitionIdRef.current + 1;
		typeTransitionIdRef.current = transitionId;

		if (reduceMotion || typePageWidthRef.current <= 0) {
			typeTransitionRef.current = null;
			setTypeTransition(null);
			typeVisualPosition.set(TRANSACTION_TYPE_INDEX[next]);
			applyTypeSwitch(next);
			return;
		}

		const transition = createTypeTransition(
			transitionId,
			type,
			next,
			typePageHeightRef.current,
		);
		typeTransitionRef.current = transition;
		setTypeTransition(transition);
	}

	useLayoutEffect(() => {
		if (typeTransition?.phase !== "preparing") return;
		if (typeTransitionRef.current?.id !== typeTransition.id) return;
		const animating = animateTypeTransition(typeTransition);
		typeTransitionRef.current = animating;
		applyTypeSwitch(animating.to);
		setTypeTransition(animating);
	}, [typeTransition?.id, typeTransition?.phase]);

	useLayoutEffect(() => {
		if (typeTransition?.phase !== "animating") return;
		typeVisualPosition.set(
			withTiming(TRANSACTION_TYPE_INDEX[typeTransition.to], {
				duration: motion.tab,
				easing: Easing.bezier(...motion.curve.out),
			}),
		);
	}, [
		typeTransition?.id,
		typeTransition?.phase,
		typeTransition?.to,
		typeVisualPosition,
	]);

	function handleKey(key: string) {
		setAmountText((previous) => {
			const next = applyCalcInput(
				previous,
				key,
				replaceAmountOnNextNumericRef.current,
			);
			replaceAmountOnNextNumericRef.current = next.replaceOnNextNumeric;
			return next.expression;
		});
	}

	function applyAmountResult(amountCents: number, nextCurrency: string) {
		setCurrency(nextCurrency);
		setAmountText(formatCents(amountCents, { grouping: false }));
		if (amountCents < 0) {
			promptSwitchOnNegative({
				cents: amountCents,
				type,
				onSwitch: switchType,
				onAbsAmountText: setAmountText,
			});
		}
	}

	// 完成：求值折叠为结果（非空时），再收起键盘。空 / 10÷0 等仅收起，不丢数据。
	function handleDone() {
		const r = evalMoneyExpr(amountText);
		setKeypadVisible(false);
		if (r !== null) applyAmountResult(r, currency);
	}

	async function openAmountKeypad() {
		Keyboard.dismiss();
		if (Platform.OS !== "android" || !isQuickKeypadAvailable()) {
			replaceAmountOnNextNumericRef.current = amountText !== "";
			setKeypadVisible(true);
			return;
		}

		try {
			const result = await openKeypad({
				initialAmountCents: evalMoneyExpr(amountText) ?? 0,
				initialCurrency: currency,
			});
			nativeKeypadClosedAtRef.current = Date.now();
			if (result) applyAmountResult(result.amountCents, result.currency);
		} catch {
			replaceAmountOnNextNumericRef.current = amountText !== "";
			setKeypadVisible(true);
		}
	}

	function showValidationError(error: TransactionValidationError): void {
		if (error === "invalidAmount") {
			amountShake.trigger();
		}
		const message = {
			invalidAmount: zh.txList.invalidAmount,
			needAccount: zh.txList.needAccount,
			needCategory: zh.txList.needCategory,
			sameAccount: zh.txList.sameAccount,
			invalidFee: zh.txList.invalidFee,
			invalidDate: zh.txList.invalidDate,
		}[error];
		showDialog(message);
	}

	// 编辑态从当前交易一键生成自动规则（Quick Categorize）：关键词取备注，分类取当前选中。
	function createRuleFromThis() {
		const keyword = keywordFromNote(note);
		if (!keyword || !categoryId) return;
		const categoryName = selectedCategory?.name ?? "";
		showDialog(
			rulesText.createFromTx,
			rulesText.createFromTxDesc(keyword, categoryName),
			[
				{ text: zh.common.cancel, style: "cancel" },
				{
					text: zh.common.confirm,
					onPress: () => {
						createRule.mutate(
							{
								name: `${keyword}→${categoryName}`,
								keyword,
								matchType: null,
								amountMin: null,
								amountMax: null,
								categoryId,
							},
							{
								onError: (error) =>
									showDialog(
										zh.common.error,
										error instanceof Error ? error.message : String(error),
									),
							},
						);
					},
				},
			],
		);
	}

	async function save(): Promise<boolean> {
		if (submissionLock.current || submitting || typeTransition) return false;
		if (reviewBlock) {
			showDialog(reviewBlock);
			return false;
		}
		if (Date.now() - nativeKeypadClosedAtRef.current < 600) return false;
		if (!inputResult.input) {
			showValidationError(inputResult.error);
			return false;
		}
		submissionLock.current = true;
		saveDismissedKeyboardRef.current = true;
		Keyboard.dismiss();
		try {
			// 分类来源：nl 需确认用户保留了识别结果（与 initialValues 一致），
			// 其余按最近一次设置分类的 origin；手选/兜底均为 manual。
			const nlInitialCategoryId = isNaturalLanguagePrefill
				? (initialValues?.categoryId ?? null)
				: null;
			const source: CategorySource =
				nlInitialCategoryId !== null &&
				categoryOrigin === "nl" &&
				categoryId === nlInitialCategoryId
					? "nl"
					: (categoryOrigin ?? "manual");
			const prediction = predictionRef.current;
			await onSubmit({ ...inputResult.input, categorySource: source });
			// 命中统计与规则计数：保存成功后 fire-and-forget，不阻塞、失败不影响保存
			void recordCategoryOutcome({
				suggestionOffered: suggestionOfferedRef.current,
				suggestionAccepted: source === "suggestion",
				nlOffered: nlInitialCategoryId !== null,
				nlAccepted: source === "nl",
			});
			if (source === "rule" && appliedRuleIdRef.current) {
				void touchRuleMatch(appliedRuleIdRef.current);
			}
			if (prediction) {
				void recordSuggestionCorrection({
					noteKey: noteKeyFromNote(note) ?? "",
					amountBucket: amountBucketOf(
						amountBaseCents ?? confirmedAmountCents ?? 0,
					),
					currency,
					hour: new Date().getHours(),
					predictedCategoryId: prediction.categoryId,
					chosenCategoryId: categoryId,
					origin: prediction.origin,
					accepted: prediction.categoryId === categoryId,
					at: Date.now(),
				});
			}
			baselineRef.current = snapshot;
			return true;
		} catch (error) {
			showDialog(zh.common.error, error instanceof Error ? error.message : formLabels.saveFailed);
			return false;
		} finally {
			submissionLock.current = false;
		}
	}

	async function handleSave() {
		if (await save()) {
			showToast(mode === "edit" ? formLabels.savedChanges : zh.tx.addSuccess);
			onSaved?.();
		}
	}
	handleSaveRef.current = handleSave;

	useImperativeHandle(
		ref,
		() => ({
			prepareDismiss: async () => {
				if (submissionLock.current || submitting) return false;
				if (closeOverlaysIfAny()) return false;
				return (mode === "edit" || prefillPolicy === "explicit") && dirty ? confirmDiscard() : true;
			},
			closeOverlaysIfAny,
			save,
		}),
	);

	function renderCategoryCell(node: CategoryNode) {
		const selectedChild = node.children.find(
			(child) => child.id === categoryId,
		);
		const selected = categoryId === node.id || selectedChild !== undefined;
		const visualCategory = selectedChild ?? node;
		const hasChildren = node.children.length > 0;
		return (
			<ScalePressable
				key={node.id}
				pressedScale={0.97}
				accessibilityRole="radio"
				accessibilityLabel={visualCategory.name}
				accessibilityState={{ checked: selected }}
				style={[
					styles.categoryChip,
					selected && { backgroundColor: colors.selection },
				]}
				onPress={() => {
					setCategoryTouched(true);
					setCategoryOrigin("manual");
					// 该父分类下已选中子分类时，点击胶囊本体保持子分类，不回退到父分类。
					// 想切回父分类请用「全部分类」弹窗。
					if (!selectedChild) setCategoryId(node.id);
				}}
			>
				<Icon
					name={resolveIconKey(visualCategory.icon, "category")}
					size={14}
					color={selected ? colors.primary : colors.text}
				/>
				<Text
					style={[
						styles.categoryChipName,
						{ color: selected ? colors.primary : colors.text, fontWeight: selected ? "600" : "400" },
					]}
					numberOfLines={1}
				>
					{visualCategory.name}
				</Text>
				{hasChildren && (
					<Pressable
						ref={(r) => {
							badgeRefs.current[node.id] = r;
						}}
						style={styles.categoryMoreBtn}
						hitSlop={6}
						onPress={(e) => {
							e.stopPropagation();
							badgeRefs.current[node.id]?.measureInWindow((x, y, _w, h) => {
								setSubmenu({ node, x, y: y + h });
							});
						}}
					>
						<Icon
							name="chevron-down"
							size={14}
							color={selected ? colors.primary : colors.textSecondary}
						/>
					</Pressable>
				)}
			</ScalePressable>
		);
	}

	// Make the current page absolute before changing the key so both native pages can coexist.
	// originX also lets an interrupted page exit from its current on-screen position.
	const typeSlideDistance = typePageWidthRef.current;
	const typeSlideDirection = typeTransition?.direction ?? 1;
	const typeTransitionId = typeTransition?.id ?? 0;
	const isOutgoingTypePage =
		typeTransition !== null && type !== typeTransition.to;
	const contentEntering = useMemo<EntryExitAnimationFunction>(() => {
		return (values: EntryAnimationsValues) => {
			"worklet";
			return {
				initialValues: {
					originX:
						values.targetOriginX + typeSlideDirection * typeSlideDistance,
				},
				animations: {
					originX: withTiming(values.targetOriginX, {
						duration: motion.tab,
						easing: Easing.bezier(...motion.curve.out),
					}),
				},
				callback: (finished: boolean) => {
					if (finished)
						scheduleOnRN(completeTypeTransition, typeTransitionId);
				},
			};
		};
	}, [
		completeTypeTransition,
		typeSlideDirection,
		typeSlideDistance,
		typeTransitionId,
	]);
	const contentExiting = useMemo<EntryExitAnimationFunction>(() => {
		return (values: ExitAnimationsValues) => {
			"worklet";
			return {
				initialValues: { originX: values.currentOriginX },
				animations: {
					originX: withTiming(
						values.currentOriginX -
							typeSlideDirection * typeSlideDistance,
						{
							duration: motion.tab,
							easing: Easing.bezier(...motion.curve.out),
						},
					),
				},
			};
		};
	}, [typeSlideDirection, typeSlideDistance]);

	// Progressive blocks fade without moving so later stages do not shift earlier content.
	// Full editor mode mounts every block together and therefore skips this animation.
	const revealEntering =
		renderMode === "staged-editor"
			? FadeIn.duration(motion.base).easing(Easing.bezier(...motion.curve.out))
			: undefined;
	// Once the type changes, the keyed page shell owns the transition.
	const blockEntering = typeSwitchedRef.current ? undefined : revealEntering;

	if (editorStage === 0) {
		const summaryAmount = evalMoneyExpr(amountText);
		const secondaryLabel =
			type === "transfer" ? zh.tx.toAccount : zh.tx.category;
		const secondaryValue =
			type === "transfer"
				? (selectedDestinationAccount?.name ?? summaryValues?.toAccountName)
				: (selectedCategory?.name ?? summaryValues?.categoryName);

		return (
			<View
				testID="transaction-editor-summary"
				pointerEvents="none"
				accessibilityLabel={`${typeLabel}, ${amountText}`}
				style={[styles.summaryRoot, { backgroundColor: colors.background }]}
			>
				<View
					style={[
						styles.summaryTypePill,
						{ backgroundColor: withAlpha(typeColor, 0.16) },
					]}
				>
					<Text style={[styles.summaryTypeText, { color: typeColor }]}>
						{typeLabel}
					</Text>
				</View>
				<View
					style={[styles.summaryAmountCard, { backgroundColor: colors.card }]}
				>
					<Text selectable style={[styles.summaryAmount, { color: colors.text }]}>
						{currencySymbol(currency)}
						{summaryAmount !== null
							? formatCents(Math.abs(summaryAmount))
							: amountText || "0.00"}
					</Text>
				</View>
				<View style={styles.summaryDetails}>
					<View
						style={[styles.summaryDetail, { backgroundColor: colors.card }]}
					>
						<Icon
							name={resolveIconKey(selectedAccount?.icon, "account")}
							size={20}
							color={typeColor}
						/>
						<View style={styles.summaryDetailText}>
							<Text
								style={[styles.summaryLabel, { color: colors.textSecondary }]}
							>
								{type === "transfer" ? zh.tx.fromAccount : zh.tx.account}
							</Text>
							<Text
								numberOfLines={1}
								style={[styles.summaryValue, { color: colors.text }]}
							>
								{selectedAccount?.name ??
									summaryValues?.accountName ??
									zh.common.loading}
							</Text>
						</View>
					</View>
					<View
						style={[styles.summaryDetail, { backgroundColor: colors.card }]}
					>
						<Icon
							name={
								type === "transfer"
									? resolveIconKey(selectedDestinationAccount?.icon, "account")
									: resolveIconKey(
											selectedCategory?.icon ?? summaryValues?.categoryIcon,
											"category",
										)
							}
							size={20}
							color={
								selectedCategory?.color ??
								summaryValues?.categoryColor ??
								typeColor
							}
						/>
						<View style={styles.summaryDetailText}>
							<Text
								style={[styles.summaryLabel, { color: colors.textSecondary }]}
							>
								{secondaryLabel}
							</Text>
							<Text
								numberOfLines={1}
								style={[styles.summaryValue, { color: colors.text }]}
							>
								{secondaryValue ?? zh.common.loading}
							</Text>
						</View>
					</View>
					{type === "transfer" && (
						<View
							style={[
								styles.summaryDetail,
								styles.summaryDetailWide,
								{ backgroundColor: colors.card },
							]}
						>
							<Icon
								name={resolveIconKey(
									selectedCategory?.icon ?? summaryValues?.categoryIcon,
									"category",
								)}
								size={20}
								color={
									selectedCategory?.color ??
									summaryValues?.categoryColor ??
									typeColor
								}
							/>
							<View style={styles.summaryDetailText}>
								<Text
									style={[styles.summaryLabel, { color: colors.textSecondary }]}
								>
									{zh.tx.transferCategory}
								</Text>
								<Text
									numberOfLines={1}
									style={[styles.summaryValue, { color: colors.text }]}
								>
									{selectedCategory?.name ??
										summaryValues?.categoryName ??
										zh.common.loading}
								</Text>
							</View>
						</View>
					)}
				</View>
				<DateTimeSemanticCards
					dateText={dateText}
					timeText={timeText}
					onPressDate={() => {}}
					onPressTime={() => {}}
				/>
			</View>
		);
	}

	return (
		<View
			ref={rootRef}
			testID="transaction-form-root"
			style={{ flex: 1, backgroundColor: colors.background }}
			onLayout={onInteractive ? () => setFormLaidOut(true) : undefined}
			onTouchStart={(e) => {
				lastTouchRef.current = {
					x: e.nativeEvent.locationX,
					y: e.nativeEvent.locationY,
					at: Date.now(),
				};
			}}
		>
			<KeyboardAvoidingView
				style={{ flex: 1 }}
				behavior={Platform.OS === "ios" ? "padding" : undefined}
			>
				<ScrollView
					ref={scrollRef}
					nestedScrollEnabled
					onLayout={() => requestAnimationFrame(revealFocusedInput)}
					removeClippedSubviews={Platform.OS === "android"}
					style={{ flex: 1 }}
					contentContainerStyle={{
						padding: 16,
						// 键盘弹出时追加底部内边距，给 ScrollView 足够滚动空间让备注避开键盘
						paddingBottom: 16 + (keyboardVisible ? keyboardHeight : 0),
					}}
					keyboardShouldPersistTaps="handled"
					onScroll={(e) => {
						scrollYRef.current = e.nativeEvent.contentOffset.y;
					}}
					scrollEventThrottle={16}
				>
					<TransactionTypeSegment
						type={type}
						visualPosition={typeVisualPosition}
						onSelect={switchType}
					/>

					<View
						testID="transaction-type-page-viewport"
						style={[
							styles.typePageViewport,
							typeTransition && { minHeight: typeTransition.minHeight },
						]}
					>
						<Animated.View
							key={type}
							collapsable={false}
							testID={`transaction-type-page-${type}`}
							entering={
								typeTransition?.phase === "animating"
									? contentEntering
									: undefined
							}
							exiting={typeTransition ? contentExiting : undefined}
							onLayout={handleTypePageLayout}
							pointerEvents={isOutgoingTypePage ? "none" : "auto"}
							accessibilityElementsHidden={isOutgoingTypePage}
							importantForAccessibility={
								isOutgoingTypePage ? "no-hide-descendants" : "auto"
							}
							style={typeTransition ? styles.typePageAbsolute : undefined}
						>
						{/* 金额 */}
						<Animated.View style={[styles.amountBox, amountShake.animatedStyle]}>
							<ScalePressable
								pressedScale={0.94}
								style={styles.currencySymbolBtn}
								hitSlop={8}
								onPress={() => {
									Keyboard.dismiss();
									setCurrencyPickerOpen(true);
								}}
							>
								<Text style={[styles.currencySymbol, { color: colors.primary }]}>
									{currencySymbol(currency)}
								</Text>
							</ScalePressable>
							<ScalePressable
								pressedScale={0.99}
								style={{ flex: 1 }}
								onPress={() => void openAmountKeypad()}
							>
								<Text
									style={[
										styles.amountInput,
										{ color: amountText ? colors.text : colors.textSecondary },
									]}
								>
									{amountText || zh.txList.amountPlaceholder}
								</Text>
							</ScalePressable>
							{preview !== null && (
								<Text style={[styles.preview, { color: colors.textSecondary }]}>
									= {formatCents(preview, { grouping: false })}
								</Text>
							)}
							{preview === null && basePreview !== null && (
								<Text style={[styles.preview, { color: colors.textSecondary }]}>
									≈ {formatCentsWithSymbol(basePreview, "CNY")}
								</Text>
							)}
						</Animated.View>

						{/* 分类 */}
						{editorStage >= 2 && (
							<Animated.View style={styles.card} entering={blockEntering}>
								<Text style={styles.sectionLabel}>
									{type === "transfer" ? zh.tx.transferCategory : zh.tx.category}
								</Text>
								<View style={styles.categoryGrid}>
									{visibleTree.map(renderCategoryCell)}
								</View>
								{!categoryTouched && categoryOrigin === "rule" && rulePick && (
									<View style={styles.ruleHintRow}>
										<Icon name="sparkles" size={13} color={colors.primary} />
										<Text
											style={[styles.ruleHintText, { color: colors.textSecondary }]}
											numberOfLines={1}
										>
											{rulesText.ruleHint(rulePick.name)}
										</Text>
									</View>
								)}
								{editorStage >= categoryAllStage &&
									categoryTree.length > mountedCategoryCount && (
										<ScalePressable
											pressedScale={0.98}
											style={[styles.allBtn, { borderColor: colors.border }]}
											onPress={() => setCategoryPickerOpen(true)}
										>
											<Icon
												name="search"
												size={16}
												color={colors.textSecondary}
											/>
											<Text
												style={[
													styles.allBtnText,
													{ color: colors.textSecondary },
												]}
											>
												{zh.tx.categoryAll}
											</Text>
											<Icon
												name="chevron-right"
												size={16}
												color={colors.textSecondary}
											/>
										</ScalePressable>
									)}
							</Animated.View>
						)}

						{/* 账户 */}
						{mountedAccountCount > 0 && (
							<Animated.View entering={blockEntering}>
								<AccountPickerCard
									label={type === "transfer" ? zh.tx.fromAccount : zh.tx.account}
									accounts={orderedAccounts}
									selectedId={effectiveAccountId}
									visibleCount={mountedAccountCount}
									showAllButton={editorStage >= accountAllStage}
									accentColor={colors.primary}
									expanded={sourceAccountExpanded}
									query={sourceAccountQuery}
									onExpandedChange={setSourceAccountExpanded}
									onQueryChange={setSourceAccountQuery}
									onSelect={(id) => {
										setAccountTouched(true);
										setAccountId(id);
										if (toAccountId === id) {
											setToAccountId(null);
											setToAccountTouched(false);
										}
									}}
									onSearchFocus={handleInlineInputFocus}
									testIDPrefix="source-account"
								/>
							</Animated.View>
						)}

						{/* 转账：转入账户 + 手续费 */}
						{mountedDestinationAccountCount > 0 && type === "transfer" && (
							<Animated.View entering={blockEntering}>
								<AccountPickerCard
									label={zh.tx.toAccount}
									accounts={orderedDestinationAccounts}
									selectedId={toAccountId}
									visibleCount={mountedDestinationAccountCount}
									showAllButton={editorStage >= destinationAccountAllStage}
									accentColor={colors.transfer}
									expanded={destAccountExpanded}
									query={destAccountQuery}
									onExpandedChange={setDestAccountExpanded}
									onQueryChange={setDestAccountQuery}
									onSelect={(id) => {
										// 只标记转入手选，转出仍可继续预测
										setToAccountTouched(true);
										setToAccountId(id);
									}}
									onSearchFocus={handleInlineInputFocus}
									testIDPrefix="destination-account"
								/>
								{editorStage >= 11 && (
									<View style={styles.card}>
										<Text style={styles.sectionLabel}>{zh.tx.fee}</Text>
										<SingleLineTextInput
											ref={feeInputRef}
											style={styles.textInput}
											value={feeText}
											onChangeText={setFeeText}
											placeholder={zh.txList.feePlaceholder}
											placeholderTextColor={colors.textSecondary}
											keyboardType="decimal-pad"
											onFocus={() => {
												setKeypadVisible(false);
												activeInputRef.current = feeInputRef.current;
												revealFocusedInput();
											}}
										/>
									</View>
								)}
							</Animated.View>
						)}

						{editorStage >= dateStage && (
							<Animated.View entering={blockEntering}>
								<DateTimeSemanticCards
									dateText={dateText}
									timeText={timeText}
									onPressDate={() => {
									setDatePickerOpen(true);
									}}
									onPressTime={() => {
										setTempTime(dayjs(`${dateText} ${timeText}`).toDate());
										setTimePickerOpen(true);
									}}
								/>
							</Animated.View>
						)}

						{/* 备注（标签为交易属性，只在此展示，不随备注编辑） */}
						{editorStage >= noteStage && (
							<Animated.View style={styles.card} entering={blockEntering}>
								<View style={styles.noteHeaderRow}>
									<Text style={styles.noteHeaderLabel}>{zh.tx.note}</Text>
									<TagChips tags={tags} />
								</View>
								<SingleLineTextInput
									ref={noteInputRef}
									style={styles.textInput}
									value={note}
									onChangeText={setNote}
									placeholder={zh.tx.notePlaceholder}
									placeholderTextColor={colors.textSecondary}
									onFocus={() => {
										setKeypadVisible(false);
										activeInputRef.current = noteInputRef.current;
										revealFocusedInput();
									}}
								/>
								{mode === "edit" && note.trim() !== "" && categoryId && (
									<Pressable
										accessibilityRole="button"
										accessibilityLabel={rulesText.createFromTx}
										style={styles.ruleCreateRow}
										onPress={createRuleFromThis}
									>
										<Icon name="sparkles" size={14} color={colors.primary} />
										<Text numberOfLines={1} style={[styles.ruleCreateText, { color: colors.primary }]}
											>
											{rulesText.createFromTx}
										</Text>
									</Pressable>
								)}
							</Animated.View>
						)}

						{/* 项目（可选，适用于所有交易类型） */}
						{editorStage >= projectStage && (
							<Animated.View style={styles.card} entering={blockEntering}>
								<Text style={styles.sectionLabel}>{zh.tx.project}</Text>
								<ScrollView horizontal showsHorizontalScrollIndicator={false}>
									<View style={styles.chipRow}>
										<Pressable
											style={[
												styles.chip,
												projectId === null && {
													backgroundColor: colors.primary,
													borderColor: colors.primary,
												},
											]}
											onPress={() => {
												setProjectTouched(true);
												autoProjectIdRef.current = null;
												setProjectId(null);
											}}
										>
											<Text
												style={{
													color:
														projectId === null
															? colors.onPrimary
															: colors.textSecondary,
													fontSize: 13,
												}}
											>
												{zh.tx.projectNone}
											</Text>
										</Pressable>
										{projects.map((p) => {
											const selected = projectId === p.id;
											return (
												<Pressable
													key={p.id}
													style={[
														styles.chip,
														selected && {
															backgroundColor: colors.primary,
															borderColor: colors.primary,
														},
													]}
													onPress={() => {
														setProjectTouched(true);
														autoProjectIdRef.current = null;
														setProjectId(p.id);
													}}
												>
													<View
														style={{
															flexDirection: "row",
															alignItems: "center",
															gap: 4,
														}}
													>
														<Icon
															name={resolveIconKey(p.icon, "category")}
															size={14}
															color={selected ? colors.onPrimary : colors.text}
														/>
														<Text
															style={{
																color: selected
																	? colors.onPrimary
																	: colors.text,
																fontSize: 13,
															}}
														>
															{p.name}
														</Text>
													</View>
												</Pressable>
											);
										})}
									</View>
								</ScrollView>
							</Animated.View>
						)}
						</Animated.View>
					</View>
				</ScrollView>

				{editorStage >= saveStage && (
					<FormActionBar
						testID="transaction-save"
						label={
							onAction
								? (actionLabel ?? zh.common.save)
								: mode === "edit"
									? formLabels.saveChanges
									: zh.common.save
						}
						hint={
							onAction
								? (reviewBlock ?? actionHint)
								: reviewBlock ??
									validationMessage ??
									(mode === "edit" && dirty ? formLabels.unsaved : undefined)
						}
						onPress={onAction ?? handleSave}
						pending={submitting}
						disabled={
							onAction
								? typeTransition !== null || submitting === true
								: !canSave || typeTransition !== null
						}
						keyboardAware={Platform.OS === "android"}
						onKeyboardRect={(rect) => {
							saveBarRectRef.current = rect;
						}}
					/>
				)}
				{keypadVisible && (
					<Animated.View
						entering={FadeIn.duration(motion.fast)}
						exiting={FadeOut.duration(motion.fast)}
						style={[
							StyleSheet.absoluteFill,
							{ backgroundColor: "rgba(0,0,0,0.25)" },
						]}
						onStartShouldSetResponder={() => {
							setKeypadVisible(false);
							return true;
						}}
					/>
				)}
			</KeyboardAvoidingView>
			{keypadVisible && (
				<Animated.View
					entering={SlideInDown.duration(motion.enter)}
					exiting={SlideOutDown.duration(motion.exit)}
				>
					<AmountKeypadPanel
						amountText={amountText}
						currency={currency}
						accentColor={typeColor}
						onKey={handleKey}
						onDone={handleDone}
						onPressCurrency={() => {
							Keyboard.dismiss();
							setCurrencyPickerOpen(true);
						}}
					/>
				</Animated.View>
			)}

			{/* 日期选择器：共享组件（Android 系统对话框 / iOS 底部滚轮面板） */}
			<DatePickerDialog
				open={datePickerOpen}
				value={dateText}
				onPick={(dateKey) => {
					setDatePickerOpen(false);
					setDateText(dateKey);
					setDateSelected(true);
				}}
				onDismiss={() => setDatePickerOpen(false)}
			/>

			{/* 时间选择器：Android 系统对话框 / iOS 底部滚轮面板（display=spinner） */}
			{timePickerOpen && Platform.OS === "android" && (
				<DateTimePicker
					value={tempTime}
					mode="time"
					display="spinner"
					onValueChange={(_event, selected) => {
						setTimePickerOpen(false);
						if (selected) setTimeText(dayjs(selected).format("HH:mm"));
					}}
					onDismiss={() => setTimePickerOpen(false)}
				/>
			)}
			{timePickerOpen && Platform.OS === "ios" && (
				<Modal
					transparent
					animationType="fade"
					onRequestClose={() => setTimePickerOpen(false)}
				>
					<Pressable
						style={styles.pickerMask}
						onPress={() => setTimePickerOpen(false)}
					>
						{/* 遮罩 fade + 面板上滑分离（业界底部弹层规范） */}
						<AnimatedPressable
							entering={SlideInDown.duration(motion.enter)}
							style={[
								styles.pickerSheet,
								{
									backgroundColor: colors.card,
									paddingBottom: insets.bottom + 8,
								},
							]}
							onPress={() => {}}
						>
							<View style={styles.pickerHeader}>
								<Pressable
									onPress={() => {
										setTimeText(dayjs(tempTime).format("HH:mm"));
										setTimePickerOpen(false);
									}}
								>
									<Text
										style={{
											color: colors.primary,
											fontSize: 16,
											fontWeight: "600",
										}}
									>
										{zh.common.done}
									</Text>
								</Pressable>
							</View>
							<DateTimePicker
								value={tempTime}
								mode="time"
								display="spinner"
								onValueChange={(_event, selected) => {
									setTempTime(selected);
								}}
							/>
						</AnimatedPressable>
					</Pressable>
				</Modal>
			)}

			{/* 币种选择器 */}
			<CurrencyPickerModal
				visible={currencyPickerOpen}
				selected={currency}
				accentColor={typeColor}
				onSelect={setCurrency}
				onClose={() => setCurrencyPickerOpen(false)}
			/>

			{/* 全部分类弹窗 */}
			<CategoryPickerModal
				visible={categoryPickerOpen}
				tree={categoryTree}
				categoryType={categoryType}
				selectedId={categoryId}
				onSelect={(id) => {
					setCategoryTouched(true);
					setCategoryOrigin("manual");
					setCategoryId(id);
				}}
				onClose={() => setCategoryPickerOpen(false)}
			/>

			{/* 子分类下拉菜单（按「更多」徽标定位） */}
			{submenu && (
				<Modal
					transparent
					animationType="fade"
					onRequestClose={() => setSubmenu(null)}
				>
					<Pressable
						style={styles.submenuMask}
						onPress={() => setSubmenu(null)}
					>
						<Pressable
							style={[
								styles.submenuCard,
								{
									backgroundColor: colors.card,
									borderColor: colors.border,
									left: Math.min(
										submenu.x,
										Dimensions.get("window").width - 184,
									),
									top: Math.min(
										submenu.y,
										Dimensions.get("window").height - 320,
									),
								},
							]}
							onPress={(e) => e.stopPropagation()}
						>
							<Text
								style={[styles.submenuTitle, { color: colors.textSecondary }]}
							>
								{submenu.node.name}
							</Text>
							{submenu.node.children.map((child) => {
								const sel = child.id === categoryId;
								return (
									<Pressable
										key={child.id}
										style={[
											styles.submenuRow,
											sel && { backgroundColor: withAlpha(typeColor, 0.12) },
										]}
										onPress={() => {
											setCategoryTouched(true);
											setCategoryOrigin("manual");
											setCategoryId(child.id);
											setSubmenu(null);
										}}
									>
										<Icon
											name={resolveIconKey(child.icon, "category")}
											size={16}
											color={child.color ?? colors.primary}
										/>
										<Text
											style={[styles.submenuRowText, { color: colors.text }]}
										>
											{child.name}
										</Text>
										{sel && <Icon name="check" size={16} color={typeColor} />}
									</Pressable>
								);
							})}
						</Pressable>
					</Pressable>
				</Modal>
			)}
		</View>
	);
}

export const TransactionForm = forwardRef<TransactionFormHandle, Props>(
	TransactionFormComponent,
);

function makeStyles({ colors }: AppTheme) {
	return StyleSheet.create({
		summaryRoot: {
			flex: 1,
			padding: 16,
			gap: 12,
		},
		summaryTypePill: {
			alignSelf: "flex-start",
			borderRadius: 999,
			paddingHorizontal: 12,
			paddingVertical: 6,
		},
		summaryTypeText: { fontSize: 14, fontWeight: "600" },
		summaryAmountCard: {
			borderRadius: 16,
			borderWidth: StyleSheet.hairlineWidth,
			borderColor: colors.border,
			paddingHorizontal: 16,
			paddingVertical: 18,
		},
		summaryAmount: {
			fontSize: 36,
			fontWeight: "700",
			fontVariant: ["tabular-nums"],
		},
		summaryDetails: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
		summaryDetail: {
			flex: 1,
			minWidth: 0,
			flexDirection: "row",
			alignItems: "center",
			gap: 8,
			borderRadius: 16,
			padding: 12,
		},
		summaryDetailWide: { flexBasis: "100%" },
		summaryDetailText: { flex: 1, minWidth: 0 },
		summaryLabel: { fontSize: 12, marginBottom: 2 },
		summaryValue: { fontSize: 14, fontWeight: "600" },
		typePageViewport: {
			position: "relative",
			overflow: "hidden",
		},
		typePageAbsolute: {
			position: "absolute",
			top: 0,
			right: 0,
			left: 0,
		},
		amountBox: {
			flexDirection: "row",
			alignItems: "center",
			backgroundColor: colors.card,
			borderRadius: 16,
			borderWidth: StyleSheet.hairlineWidth,
			borderColor: colors.border,
			paddingHorizontal: 16,
			marginBottom: 12,
		},
		currencySymbol: { fontSize: 28, fontWeight: "600" },
		currencySymbolBtn: { marginRight: 8, paddingVertical: 4 },
		amountInput: {
			flex: 1,
			fontSize: 36,
			fontWeight: "700",
			paddingVertical: 14,
		},
		preview: { fontSize: 16, fontWeight: "500", flexShrink: 1 },
		card: {
			backgroundColor: colors.card,
			borderRadius: 16,
			borderWidth: StyleSheet.hairlineWidth,
			borderColor: colors.border,
			padding: 12,
			marginBottom: 12,
		},
		sectionLabel: {
			color: colors.textSecondary,
			fontSize: 13,
			marginBottom: 8,
		},
		noteHeaderRow: {
			flexDirection: "row",
			alignItems: "center",
			gap: 6,
			marginBottom: 8,
		},
		noteHeaderLabel: { color: colors.textSecondary, fontSize: 13, flex: 1 },
		categoryGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
		ruleHintRow: {
			flexDirection: "row",
			alignItems: "center",
			gap: 5,
			marginTop: 8,
		},
		ruleHintText: { fontSize: 11, flex: 1 },
		ruleCreateRow: {
			flexDirection: "row",
			alignItems: "center",
			gap: 6,
			marginTop: 10,
			paddingVertical: 4,
		},
		ruleCreateText: { fontSize: 12, fontWeight: "600" },
		categoryChip: {
			minHeight: 44,
			flexDirection: "row",
			alignItems: "center",
			gap: 6,
			paddingHorizontal: 10,
			paddingVertical: 7,
			borderRadius: 10,
			backgroundColor: colors.raised,
		},
		categoryChipName: { fontSize: 13 },
		categoryMoreBtn: { marginLeft: 2, padding: 2 },
		allBtn: {
			minHeight: 48,
			flexDirection: "row",
			alignItems: "center",
			justifyContent: "center",
			gap: 6,
			marginTop: 8,
			paddingTop: 8,
			borderTopWidth: StyleSheet.hairlineWidth,
			borderColor: colors.border,
		},
		allBtnText: { fontSize: 13, fontWeight: "500" },
		submenuMask: { flex: 1, backgroundColor: "rgba(0,0,0,0.25)" },
		submenuCard: {
			position: "absolute",
			width: 180,
			borderRadius: 10,
			borderWidth: 1,
			padding: 6,
			elevation: 6,
			shadowColor: "#000",
			shadowOpacity: 0.2,
			shadowRadius: 8,
			shadowOffset: { width: 0, height: 3 },
		},
		submenuTitle: {
			fontSize: 12,
			paddingHorizontal: 8,
			paddingTop: 4,
			paddingBottom: 6,
		},
		submenuRow: {
			flexDirection: "row",
			alignItems: "center",
			gap: 8,
			paddingVertical: 8,
			paddingHorizontal: 8,
			borderRadius: 8,
		},
		submenuRowText: { flex: 1, fontSize: 14 },
		chipRow: { flexDirection: "row", gap: 8 },
		chip: {
			minHeight: 44,
			justifyContent: "center",
			paddingHorizontal: 12,
			paddingVertical: 7,
			borderRadius: 16,
			borderWidth: 1,
			borderColor: colors.border,
			marginBottom: 4,
		},
		textInput: {
			minHeight: 48,
			color: colors.text,
			fontSize: 15,
			paddingHorizontal: 10,
			borderWidth: 1,
			borderColor: colors.border,
			borderRadius: 8,
		},
		pickerMask: {
			flex: 1,
			backgroundColor: "rgba(0,0,0,0.4)",
			justifyContent: "flex-end",
		},
		pickerSheet: { borderTopLeftRadius: 14, borderTopRightRadius: 14 },
		pickerHeader: {
			flexDirection: "row",
			justifyContent: "flex-end",
			padding: 12,
		},
	});
}
