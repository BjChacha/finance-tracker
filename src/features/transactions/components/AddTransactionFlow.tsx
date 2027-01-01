import { forwardRef, useCallback, useRef, useState, type ForwardedRef } from "react";
import { View } from "react-native";
import Animated, {
	Easing,
	FadeIn,
	ReduceMotion,
} from "react-native-reanimated";
import { SecondarySheetScreen } from "@/components/navigation/secondary-sheet-screen";
import type { TransactionType } from "@/db/schema";
import { zh } from "@/i18n/zh";
import { appendCalcKey, evalMoneyExpr } from "@/lib/calc";
import { formatCents } from "@/lib/money";
import { motion, useTheme } from "@/theme";
import type { AddTransactionLaunch } from "../addTransactionLaunch";
import { useCreateTransaction } from "../hooks";
import { promptSwitchOnNegative } from "../promptSwitchOnNegative";
import { AmountKeypadPanel } from "./AmountKeypadPanel";
import { CurrencyPickerModal } from "./CurrencyPickerModal";
import {
	TransactionForm,
	type TransactionFormHandle,
	type TxFormInitialValues,
} from "./TransactionForm";

type Stage =
	| { kind: "keypad" }
	| { kind: "form"; initial: Partial<TxFormInitialValues>; animate: boolean };

type Props = AddTransactionLaunch & {
	presentation?: "sheet" | "screen";
	/** 客户端幂等键（快捷记账 handoffId）：防双触发重复落库 */
	clientTag?: string | null;
	onClose: () => void;
	onCreated: () => void;
	onInteractive?: () => void;
	onEntered?: () => void;
	beforeEntry?: () => void | Promise<void>;
	initialScrimOpacity?: number;
	skipEntryAnimation?: boolean;
	skipExitAnimation?: boolean;
	renderMode?: "staged-editor" | "editor";
	stageFramesPerStep?: number;
	/** Return false to close a nested form overlay before dismissing the sheet. */
	onBeforeDismiss?: () => boolean | Promise<boolean>;
};

function AddTransactionFlowComponent(
	{
		initialAmountCents,
		initialCurrency,
		initialType,
		initialTypeExplicit,
		clientTag,
		presentation = "sheet",
		onClose,
		onCreated,
		onInteractive,
		onEntered,
		beforeEntry,
		initialScrimOpacity,
		skipEntryAnimation,
		skipExitAnimation,
		renderMode,
		stageFramesPerStep,
		onBeforeDismiss,
	}: Props,
	ref: ForwardedRef<TransactionFormHandle>,
) {
	const { colors } = useTheme();
	const create = useCreateTransaction();
	const [stage, setStage] = useState<Stage>(
		initialAmountCents !== null
			? {
					kind: "form",
					initial: {
						type: initialType,
						amount: initialAmountCents,
						currency: initialCurrency,
						typeLocked: initialTypeExplicit,
					},
					animate: false,
				}
			: { kind: "keypad" },
	);
	const [amountText, setAmountText] = useState("");
	const [currency, setCurrency] = useState(initialCurrency);
	const [currencyPickerOpen, setCurrencyPickerOpen] = useState(false);
	const formHandleRef = useRef<TransactionFormHandle>(null);
	const setFormRef = useCallback(
		(handle: TransactionFormHandle | null) => {
			formHandleRef.current = handle;
			if (typeof ref === "function") ref(handle);
			else if (ref) ref.current = handle;
		},
		[ref],
	);
	// Dismissing a create form with unsaved edits must confirm before discarding; the route-level
	// handler still gets a chance to close nested overlays first.
	const handleBeforeDismiss = useCallback(async () => {
		if (stage.kind === "form") {
			const canDiscard = (await formHandleRef.current?.prepareDismiss()) ?? true;
			if (!canDiscard) return false;
		}
		return (await onBeforeDismiss?.()) ?? true;
	}, [onBeforeDismiss, stage.kind]);

	const evaluated = evalMoneyExpr(amountText);

	function handleKey(key: string) {
		if (key === "C") {
			setAmountText("");
			return;
		}
		setAmountText((previous) => appendCalcKey(previous, key));
	}

	function goForm(type: TransactionType, cents: number, typeLocked: boolean) {
		setStage({
			kind: "form",
			initial: { type, amount: cents, currency, typeLocked },
			animate: true,
		});
	}

	function confirm() {
		const result = evalMoneyExpr(amountText);
		if (result === null || result === 0) return;
		setAmountText(formatCents(result, { grouping: false }));
		// 深链显式指定类型（含 transfer）时键盘阶段确认沿用该类型；
		// 未显式指定时正数走默认支出，仍可被预测（不视为显式）。
		const nextType: TransactionType = initialTypeExplicit ? initialType : "expense";
		if (result < 0) {
			promptSwitchOnNegative({
				cents: result,
				type: nextType,
				// 负数触发 +/- 确认时，用户显式选择了收入类型
				onSwitch: (opposite) => goForm(opposite, Math.abs(result), true),
				onAbsAmountText: setAmountText,
			});
			return;
		}
		goForm(nextType, result, initialTypeExplicit);
	}

	function renderContent(completeCreate: () => void) {
		return (
			<>
				{stage.kind === "keypad" && (
					<AmountKeypadPanel
						amountText={amountText}
						currency={currency}
						accentColor={colors.expense}
						onKey={handleKey}
						onDone={confirm}
						onPressCurrency={() => setCurrencyPickerOpen(true)}
						okDisabled={evaluated === null || evaluated === 0}
					/>
				)}

				{stage.kind === "form" && (
					<Animated.View
						entering={
							stage.animate
								? FadeIn.duration(motion.base)
										.easing(Easing.bezier(...motion.sheetCurve))
										.reduceMotion(ReduceMotion.System)
								: undefined
						}
						style={{ flex: 1, backgroundColor: colors.background }}
					>
						<TransactionForm
							ref={setFormRef}
							mode="create"
							initialValues={stage.initial}
							clientTag={clientTag}
							submitting={create.isPending}
							onInteractive={onInteractive}
							renderMode={renderMode}
							stageFramesPerStep={stageFramesPerStep}
							onSubmit={async (input) => { await create.mutateAsync(input); }}
							onSaved={completeCreate}
						/>
					</Animated.View>
				)}

				<CurrencyPickerModal
					visible={currencyPickerOpen}
					selected={currency}
					accentColor={colors.expense}
					onSelect={setCurrency}
					onClose={() => setCurrencyPickerOpen(false)}
				/>
			</>
		);
	}

	if (presentation === "screen") {
		return (
			<View
				style={{
					flex: 1,
					justifyContent: stage.kind === "keypad" ? "flex-end" : undefined,
					backgroundColor: colors.background,
				}}
			>
				{renderContent(onCreated)}
			</View>
		);
	}

	return (
		<SecondarySheetScreen
			variant={stage.kind === "keypad" ? "compact" : "large"}
			title={stage.kind === "form" ? zh.tx.addTitle : undefined}
			onEntered={onEntered}
			beforeEntry={beforeEntry}
			initialScrimOpacity={initialScrimOpacity}
			skipEntryAnimation={skipEntryAnimation}
			skipExitAnimation={skipExitAnimation}
			onBeforeDismiss={handleBeforeDismiss}
			onDismiss={onClose}
		>
			{({ dismiss }) => renderContent(() => dismiss(onCreated))}
		</SecondarySheetScreen>
	);
}

export const AddTransactionFlow = forwardRef(AddTransactionFlowComponent);
