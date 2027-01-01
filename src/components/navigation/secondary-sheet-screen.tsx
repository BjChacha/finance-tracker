import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useRef,
	useState,
} from "react";
import { useFocusEffect, useRouter } from "expo-router";
import {
	BackHandler,
	type LayoutChangeEvent,
	Pressable,
	StyleSheet,
	Text,
	useWindowDimensions,
	View,
	AppState,
	type AppStateStatus,
	Platform,
} from "react-native";
import Animated, {
	cancelAnimation,
	Easing,
	interpolate,
	LinearTransition,
	ReduceMotion,
	runOnJS,
	useAnimatedStyle,
	useSharedValue,
	withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, type IconName } from "@/components/Icon";
import { zh } from "@/i18n/zh";
import { elevation, motion, radius, typography, useTheme } from "@/theme";

export type SheetVariant = "compact" | "large";
export type SheetDismiss = (afterDismiss?: () => void) => void;

type SheetRenderContext = {
	dismiss: SheetDismiss;
};

type SheetSlot = ReactNode | ((context: SheetRenderContext) => ReactNode);

type Props = {
	children: SheetSlot;
	variant?: SheetVariant;
	title?: string;
	headerLeft?: SheetSlot | null;
	headerRight?: SheetSlot;
	dismissOnBackdrop?: boolean;
	onBeforeDismiss?: () => boolean | Promise<boolean>;
	onDismiss?: () => void;
	onBackPress?: () => boolean;
	onEntered?: () => void;
	beforeEntry?: () => void | Promise<void>;
	initialScrimOpacity?: number;
	skipEntryAnimation?: boolean;
	skipExitAnimation?: boolean;
};

type SheetHeaderIconButtonProps = {
	icon: IconName;
	label: string;
	onPress: () => void;
	color?: string;
};

export type SecondarySheetSurfaceProps = {
	visible: boolean;
	preparing?: boolean;
	interactive?: boolean;
	children: ReactNode;
	variant?: SheetVariant;
	title?: string;
	headerLeft?: ReactNode | null;
	headerRight?: ReactNode;
	dismissOnBackdrop?: boolean;
	onRequestDismiss: () => void;
	onEntered?: () => void;
	onExited?: () => void;
};

const sheetEasing = Easing.bezier(...motion.sheetCurve);

/** Upper bound for a sheet entry to finish before it is forced to its open state. */
const ENTRY_WATCHDOG_MS = 1500;
/** Upper bound for a controlled surface transition to fire its finished callback. */
const SURFACE_WATCHDOG_MS = 900;

const SheetDismissContext = createContext<SheetDismiss | null>(null);

export function useSheetDismiss(): SheetDismiss {
	const dismiss = useContext(SheetDismissContext);
	if (!dismiss) {
		throw new Error("useSheetDismiss must be used inside SecondarySheetScreen");
	}
	return dismiss;
}

export function SheetHeaderIconButton({
	icon,
	label,
	onPress,
	color,
}: SheetHeaderIconButtonProps) {
	const { colors } = useTheme();

	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			hitSlop={8}
			style={({ pressed }) => [styles.headerButton, { opacity: pressed ? 0.55 : 1 }]}
			onPress={onPress}
		>
			<Icon name={icon} size={22} color={color ?? colors.primary} />
		</Pressable>
	);
}

export function SecondarySheetSurface({
	visible,
	preparing = false,
	interactive = visible,
	children,
	variant = "large",
	title,
	headerLeft,
	headerRight,
	dismissOnBackdrop = true,
	onRequestDismiss,
	onEntered,
	onExited,
}: SecondarySheetSurfaceProps) {
	const { height } = useWindowDimensions();
	const insets = useSafeAreaInsets();
	const { colors } = useTheme();
	const progress = useSharedValue(0);
	const travelDistance = useSharedValue(height + insets.bottom + 32);
	const [laidOut, setLaidOut] = useState(false);
	const [presented, setPresented] = useState(false);
	const visibleRef = useRef(visible);
	const lastAnimatedTargetRef = useRef(0);
	const notifiedStateRef = useRef<boolean | null>(null);
	const notifyWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const onEnteredRef = useRef(onEntered);
	const onExitedRef = useRef(onExited);
	const previousVariantRef = useRef(variant);
	const shouldAnimateLayout = previousVariantRef.current !== variant;

	useEffect(() => {
		visibleRef.current = visible;
	}, [visible]);

	useEffect(() => {
		onEnteredRef.current = onEntered;
		onExitedRef.current = onExited;
	}, [onEntered, onExited]);

	useEffect(() => {
		previousVariantRef.current = variant;
	}, [variant]);

	const notifyTransitionFinished = useCallback((opened: boolean) => {
		if (visibleRef.current !== opened) return;
		if (notifiedStateRef.current === opened) return;
		notifiedStateRef.current = opened;
		if (opened) onEnteredRef.current?.();
		else {
			setPresented(false);
			onExitedRef.current?.();
		}
	}, []);

	const clearNotifyWatchdog = useCallback(() => {
		if (notifyWatchdogRef.current !== null) {
			clearTimeout(notifyWatchdogRef.current);
			notifyWatchdogRef.current = null;
		}
	}, []);

	const scheduleNotifyWatchdog = useCallback(
		(target: number) => {
			clearNotifyWatchdog();
			notifyWatchdogRef.current = setTimeout(() => {
				notifyWatchdogRef.current = null;
				if (!laidOut || visibleRef.current !== (target === 1)) return;
				if (notifiedStateRef.current === (target === 1)) return;
				// The native animation callback was dropped (view detached / backgrounded). Commit
				// the resting state and notify so the host cannot stay stuck mid-transition.
				cancelAnimation(progress);
				progress.value = target;
				notifyTransitionFinished(target === 1);
			}, SURFACE_WATCHDOG_MS);
		},
		[clearNotifyWatchdog, laidOut, notifyTransitionFinished, progress],
	);

	useEffect(() => clearNotifyWatchdog, [clearNotifyWatchdog]);

	useEffect(() => {
		if (visible || preparing) setPresented(true);
	}, [preparing, visible]);

	const driveProgress = useCallback(
		(target: number) => {
			notifiedStateRef.current = null;
			progress.value = withTiming(
				target,
				{
					duration: target === 1 ? motion.sheetEnter : motion.sheetExit,
					easing: sheetEasing,
					reduceMotion: ReduceMotion.System,
				},
				(finished) => {
					if (finished) runOnJS(notifyTransitionFinished)(target === 1);
				},
			);
			scheduleNotifyWatchdog(target);
		},
		[notifyTransitionFinished, progress, scheduleNotifyWatchdog],
	);

	useEffect(() => {
		if (!laidOut) return;
		const target = visible ? 1 : 0;
		if (lastAnimatedTargetRef.current === target) return;
		lastAnimatedTargetRef.current = target;
		driveProgress(target);
	}, [driveProgress, laidOut, visible]);

	// Foreground recovery: a transition interrupted by backgrounding can leave the surface
	// frozen mid-animation (vsync-backed completion callbacks are dropped). Re-drive toward
	// the current target so onEntered/onExited still fire instead of stranding the sheet.
	useEffect(() => {
		if (Platform.OS !== "android") return;
		const subscription = AppState.addEventListener(
			"change",
			(state: AppStateStatus) => {
				if (state !== "active" || !laidOut) return;
				const target = visibleRef.current ? 1 : 0;
				cancelAnimation(progress);
				driveProgress(target);
			},
		);
		return () => subscription.remove();
	}, [driveProgress, laidOut]);

	useEffect(() => {
		if (!laidOut || visible || !preparing) return;
		progress.value = 0.001;
	}, [laidOut, preparing, progress, visible]);

	useEffect(() => {
		if (!visible || Platform.OS !== "android") return;
		const subscription = BackHandler.addEventListener(
			"hardwareBackPress",
			() => {
				onRequestDismiss();
				return true;
			},
		);
		return () => subscription.remove();
	}, [onRequestDismiss, visible]);

	const handleCardLayout = useCallback(
		(event: LayoutChangeEvent) => {
			travelDistance.value =
				event.nativeEvent.layout.height + Math.max(insets.bottom, 12);
			setLaidOut(true);
		},
		[insets.bottom, travelDistance],
	);

	const maxLargeHeight = Math.max(0, height - insets.top - 12);
	const largeHeight = Math.min(Math.round(height * 0.82), maxLargeHeight);
	// 卡片 opacity 只在 progress 前段快速淡入，之后保持不透明：
	// 若与 progress 同步衰减，退出时卡片在前 1/4 时长内就淡成半透明，
	// 剩余 3/4 的下滑过程几乎不可见（「退出看不到动画」的根因）。
	const cardAnimatedStyle = useAnimatedStyle(() => ({
		opacity: interpolate(progress.value, [0, 0.15, 1], [0, 1, 1]),
		transform: [{ translateY: (1 - progress.value) * travelDistance.value }],
	}));
	const scrimAnimatedStyle = useAnimatedStyle(() => ({
		opacity: interpolate(progress.value, [0, 1], [0, 0.38]),
	}));
	const showHeader =
		title !== undefined ||
		headerLeft !== undefined ||
		headerRight !== undefined;
	const surfaceActive = presented || visible || preparing;

	return (
		<View
			testID="secondary-sheet-surface"
			pointerEvents={surfaceActive ? "box-none" : "none"}
			style={styles.root}
		>
			<Animated.View
				pointerEvents="none"
				style={[StyleSheet.absoluteFill, styles.scrim, scrimAnimatedStyle]}
			/>
			{dismissOnBackdrop && surfaceActive && (
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={zh.common.close}
					accessibilityElementsHidden={!visible}
					importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
					style={StyleSheet.absoluteFill}
					onPress={onRequestDismiss}
				/>
			)}

			<Animated.View
				testID="secondary-sheet-card"
				renderToHardwareTextureAndroid
				onLayout={handleCardLayout}
				layout={
					shouldAnimateLayout
						? LinearTransition.duration(motion.sheetEnter)
								.easing(sheetEasing)
								.reduceMotion(ReduceMotion.System)
						: undefined
				}
				style={[
					styles.cardShell,
					variant === "large" ? { height: largeHeight } : styles.compactShell,
					cardAnimatedStyle,
				]}
			>
				<View
					accessibilityViewIsModal={visible}
					style={[
						styles.cardSurface,
						variant === "large" && styles.largeSurface,
						{ backgroundColor: colors.background, borderColor: colors.border },
					]}
				>
					{showHeader && (
						<View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
							<View style={styles.headerSide}>
								{headerLeft === undefined ? (
									<Pressable
										accessibilityRole="button"
										accessibilityLabel={zh.common.close}
										hitSlop={8}
										style={styles.headerButton}
										onPress={onRequestDismiss}
									>
										<Icon name="x" size={22} color={colors.text} />
									</Pressable>
								) : (
									headerLeft
								)}
							</View>
							<Text
								numberOfLines={1}
								style={[styles.headerTitle, { color: colors.text }]}
							>
								{title}
							</Text>
							<View style={styles.headerSide}>{headerRight}</View>
						</View>
					)}
					<View
						pointerEvents={interactive ? "auto" : "none"}
						style={
							variant === "large"
								? [styles.largeBody, { paddingBottom: insets.bottom }]
								: undefined
						}
					>
						{children}
					</View>
				</View>
			</Animated.View>
		</View>
	);
}

export function SecondarySheetScreen({
	children,
	variant = "large",
	title,
	headerLeft,
	headerRight,
	dismissOnBackdrop = true,
	onBeforeDismiss,
	onDismiss,
	onBackPress,
	onEntered,
	beforeEntry,
	initialScrimOpacity = 0,
	skipEntryAnimation = false,
	skipExitAnimation = false,
}: Props) {
	const router = useRouter();
	const { height } = useWindowDimensions();
	const insets = useSafeAreaInsets();
	const { colors } = useTheme();
	const progress = useSharedValue(skipEntryAnimation ? 1 : 0);
	const travelDistance = useSharedValue(height + insets.bottom + 32);
	const closingRef = useRef(false);
	const dismissRequestRef = useRef(false);
	const entryStartedRef = useRef(false);
	const entryCompletedRef = useRef(false);
	const entryFrameRef = useRef<number | null>(null);
	const entryWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const entryPreparationRef = useRef(0);
	const onEnteredRef = useRef(onEntered);
	const beforeEntryRef = useRef(beforeEntry);
	const clearDismissFallback = useCallback(() => {
		if (router.canGoBack?.()) router.back();
		else if (typeof router.replace === "function") router.replace("/");
		else router.back();
	}, [router]);
	const dismissActionRef = useRef<() => void>(onDismiss ?? clearDismissFallback);
	const previousVariantRef = useRef(variant);
	const shouldAnimateLayout = previousVariantRef.current !== variant;

	useEffect(() => {
		dismissActionRef.current = onDismiss ?? clearDismissFallback;
	}, [clearDismissFallback, onDismiss]);

	useEffect(() => {
		onEnteredRef.current = onEntered;
		beforeEntryRef.current = beforeEntry;
	}, [beforeEntry, onEntered]);

	useEffect(() => {
		previousVariantRef.current = variant;
	}, [variant]);

	const clearEntryWatchdog = useCallback(() => {
		if (entryWatchdogRef.current !== null) {
			clearTimeout(entryWatchdogRef.current);
			entryWatchdogRef.current = null;
		}
	}, []);

	useEffect(
		() => () => {
			entryPreparationRef.current += 1;
			if (entryFrameRef.current !== null) {
				cancelAnimationFrame(entryFrameRef.current);
			}
			clearEntryWatchdog();
		},
		[clearEntryWatchdog],
	);

	const notifyEntered = useCallback(() => {
		if (entryCompletedRef.current) return;
		entryCompletedRef.current = true;
		onEnteredRef.current?.();
	}, []);

	/**
	 * Watchdog fallback: if layout, rAF or the native animation completion callback is lost
	 * (backgrounded/reattached view, dropped vsync), jump straight to the open state and notify
	 * so the sheet never strands at progress 0 (card invisible to accessibility and taps).
	 * Even when the animation reported completion, re-commit the resting style: on a cold
	 * launch the native timing can finish before the card attaches, leaving the shared value
	 * final but the mounted view stuck at its initial progress=0 style.
	 */
	const forceCompleteEntry = useCallback(() => {
		if (closingRef.current) return;
		if (!entryCompletedRef.current) {
			entryPreparationRef.current += 1;
			if (entryFrameRef.current !== null) {
				cancelAnimationFrame(entryFrameRef.current);
				entryFrameRef.current = null;
			}
			progress.value = 1;
			notifyEntered();
		}
		progress.value = 0.999;
		progress.value = withTiming(
			1,
			{
				duration: 32,
				easing: sheetEasing,
				reduceMotion: ReduceMotion.System,
			},
		);
	}, [notifyEntered, progress]);

	// Mount-level watchdog: onLayout or rAF can be lost entirely on a cold launch (screen
	// attached before the window has a size, or vsync frames withheld). Start a guaranteed
	// catch-all from mount so the sheet cannot remain at progress 0 with an invisible card.
	useEffect(() => {
		const timer = setTimeout(() => {
			if (closingRef.current || entryCompletedRef.current) return;
			// Only force when layout never arrived at all; an in-flight asynchronous
			// beforeEntry preparation is legitimate and owns its own entry watchdog.
			if (!entryStartedRef.current) {
				entryStartedRef.current = true;
				forceCompleteEntry();
			}
		}, ENTRY_WATCHDOG_MS + 100);
		return () => clearTimeout(timer);
	}, [forceCompleteEntry]);

	// Re-usable entry starter: also invoked by foreground recovery below.
	const beginEntryFromCurrentState = useCallback(() => {
		const preparation = entryPreparationRef.current + 1;
		entryPreparationRef.current = preparation;

		const startEntry = () => {
			if (closingRef.current || entryPreparationRef.current !== preparation) {
				return;
			}
			clearEntryWatchdog();
			entryWatchdogRef.current = setTimeout(() => {
				entryWatchdogRef.current = null;
				if (entryPreparationRef.current !== preparation) return;
				forceCompleteEntry();
			}, ENTRY_WATCHDOG_MS);
			entryFrameRef.current = requestAnimationFrame(() => {
				entryFrameRef.current = null;
				if (closingRef.current || entryPreparationRef.current !== preparation) {
					return;
				}
				if (skipEntryAnimation) {
					progress.value = 1;
					notifyEntered();
					return;
				}
				progress.value = withTiming(
					1,
					{
						duration: motion.sheetEnter,
						easing: sheetEasing,
						reduceMotion: ReduceMotion.System,
					},
					(finished) => {
						if (finished) runOnJS(notifyEntered)();
					},
				);
			});
		};

		try {
			const result = beforeEntryRef.current?.();
			if (result && typeof result.then === "function") {
				void Promise.resolve(result).then(startEntry, startEntry);
				return;
			}
		} catch {
			// Entry preparation is fail-open so a native handoff cannot strand the sheet.
		}
		startEntry();
	}, [clearEntryWatchdog, forceCompleteEntry, notifyEntered, progress, skipEntryAnimation]);

	const handleCardLayout = useCallback(
		(event: LayoutChangeEvent) => {
			const measuredTravelDistance =
				event.nativeEvent.layout.height + Math.max(insets.bottom, 12);
			if (entryStartedRef.current) {
				if (entryCompletedRef.current) {
					travelDistance.value = measuredTravelDistance;
				}
				return;
			}
			if (closingRef.current) return;
			travelDistance.value = measuredTravelDistance;
			entryStartedRef.current = true;
			beginEntryFromCurrentState();
		},
		[beginEntryFromCurrentState, insets.bottom, travelDistance],
	);

	const finishDismiss = useCallback(() => {
		dismissActionRef.current();
	}, []);

	const startDismiss = useCallback<SheetDismiss>(
		(afterDismiss) => {
			if (closingRef.current) return;
			closingRef.current = true;
			clearEntryWatchdog();
			if (afterDismiss) dismissActionRef.current = afterDismiss;
			if (skipExitAnimation) {
				finishDismiss();
				return;
			}
			progress.value = withTiming(
				0,
				{
					duration: motion.sheetExit,
					easing: sheetEasing,
					reduceMotion: ReduceMotion.System,
				},
				(finished) => {
					if (finished) runOnJS(finishDismiss)();
				},
			);
		},
		[clearEntryWatchdog, finishDismiss, progress, skipExitAnimation],
	);

	// Foreground recovery: the OS can drop vsync-backed callbacks (native postOnAnimation,
	// rAF, withTiming completion) while the sheet is mid-entry or mid-exit. Without this a
	// backgrounded sheet keeps stale closingRef/entryStarted state forever — every dismiss,
	// back and scrim tap is then silently swallowed and the screen is trapped.
	useEffect(() => {
		if (Platform.OS !== "android") return;
		const subscription = AppState.addEventListener(
			"change",
			(state: AppStateStatus) => {
				if (state !== "active") return;
				if (closingRef.current) {
					// A dismiss was requested but its exit never completed. Complete it now without
					// replaying the exit animation: the user already left mid-dismiss, so finishing
					// the action beats trapping the screen behind a dead guard.
					dismissRequestRef.current = false;
					finishDismiss();
					return;
				}
				if (entryStartedRef.current && !entryCompletedRef.current) {
					// Entry was interrupted (rAF/withTiming callback dropped): restart it.
					beginEntryFromCurrentState();
					return;
				}
				if (!entryStartedRef.current && !entryCompletedRef.current) {
					// Layout never arrived (e.g. view attached while backgrounded). Start entry now
					// so the sheet cannot stay stuck at progress 0.
					entryStartedRef.current = true;
					beginEntryFromCurrentState();
					return;
				}
				if (entryCompletedRef.current) {
					// A keypad round-trip can background the activity mid-entry; reanimated then
					// finishes the animation while the view is detached and never re-commits the
					// final style, leaving the card stuck at opacity 0 (screen looks "gone" while
					// the scrim stays). Nudge the shared value to force a fresh style commit.
					progress.value = 0.999;
					progress.value = withTiming(
						1,
						{
							duration: 32,
							easing: sheetEasing,
							reduceMotion: ReduceMotion.System,
						},
					);
				}
			},
		);
		return () => subscription.remove();
	}, [beginEntryFromCurrentState, finishDismiss]);

	const dismiss = useCallback<SheetDismiss>(
		(afterDismiss) => {
			if (closingRef.current || dismissRequestRef.current) return;
			dismissRequestRef.current = true;
			void (async () => {
				try {
					const canDismiss = (await onBeforeDismiss?.()) ?? true;
					dismissRequestRef.current = false;
					if (canDismiss) startDismiss(afterDismiss);
				} catch {
					dismissRequestRef.current = false;
				}
			})();
		},
		[onBeforeDismiss, startDismiss],
	);

	useFocusEffect(
		useCallback(() => {
			closingRef.current = false;
			dismissRequestRef.current = false;
			if (Platform.OS !== "android") return;
			const subscription = BackHandler.addEventListener(
				"hardwareBackPress",
				() => {
					if (onBackPress?.()) return true;
					dismiss();
					return true;
				},
			);
			return () => subscription.remove();
		}, [dismiss, onBackPress]),
	);

	const maxLargeHeight = Math.max(0, height - insets.top - 12);
	const largeHeight = Math.min(Math.round(height * 0.82), maxLargeHeight);
	const cardAnimatedStyle = useAnimatedStyle(() => ({
		opacity: interpolate(progress.value, [0, 0.15, 1], [0, 1, 1]),
		transform: [{ translateY: (1 - progress.value) * travelDistance.value }],
	}));
	const scrimAnimatedStyle = useAnimatedStyle(() => ({
		opacity: interpolate(progress.value, [0, 1], [initialScrimOpacity, 0.38]),
	}));

	const body =
		typeof children === "function" ? children({ dismiss }) : children;
	const resolvedHeaderLeft =
		typeof headerLeft === "function" ? headerLeft({ dismiss }) : headerLeft;
	const resolvedHeaderRight =
		typeof headerRight === "function" ? headerRight({ dismiss }) : headerRight;
	const showHeader =
		title !== undefined ||
		headerLeft !== undefined ||
		headerRight !== undefined;
	return (
		<SheetDismissContext.Provider value={dismiss}>
			<View style={styles.root}>
				<Animated.View
					testID="secondary-sheet-scrim"
					pointerEvents="none"
					style={[StyleSheet.absoluteFill, styles.scrim, scrimAnimatedStyle]}
				/>
				{dismissOnBackdrop && (
					<Pressable
						accessibilityRole="button"
						accessibilityLabel={zh.common.close}
						style={StyleSheet.absoluteFill}
						onPress={() => dismiss()}
					/>
				)}

				<Animated.View
					testID="secondary-sheet-card"
					onLayout={handleCardLayout}
					layout={
						shouldAnimateLayout
							? LinearTransition.duration(motion.sheetEnter)
									.easing(sheetEasing)
									.reduceMotion(ReduceMotion.System)
							: undefined
					}
					style={[
						styles.cardShell,
						variant === "large" ? { height: largeHeight } : styles.compactShell,
						cardAnimatedStyle,
					]}
				>
					<View
						accessibilityViewIsModal
						style={[
							styles.cardSurface,
							variant === "large" && styles.largeSurface,
							{
								backgroundColor: colors.background,
								borderColor: colors.border,
							},
						]}
					>
						{showHeader && (
							<View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
								<View style={styles.headerSide}>
									{headerLeft === undefined ? (
										<Pressable
											accessibilityRole="button"
											accessibilityLabel={zh.common.close}
											hitSlop={8}
											style={styles.headerButton}
											onPress={() => dismiss()}
										>
											<Icon name="x" size={22} color={colors.text} />
										</Pressable>
									) : (
										resolvedHeaderLeft
									)}
								</View>
								<Text
									numberOfLines={1}
									style={[styles.headerTitle, { color: colors.text }]}
								>
									{title}
								</Text>
								<View style={styles.headerSide}>{resolvedHeaderRight}</View>
							</View>
						)}
						<View
							style={
								variant === "large"
									? [styles.largeBody, { paddingBottom: insets.bottom }]
									: undefined
							}
						>
							{body}
						</View>
					</View>
				</Animated.View>
			</View>
		</SheetDismissContext.Provider>
	);
}

const styles = StyleSheet.create({
	root: {
		position: "absolute",
		top: 0,
		right: 0,
		bottom: 0,
		left: 0,
		justifyContent: "flex-end",
	},
	scrim: {
		backgroundColor: "#040A12",
	},
	cardShell: {
		width: "100%",
		borderTopLeftRadius: radius.xxl,
		borderTopRightRadius: radius.xxl,
		boxShadow: elevation.sheet,
	},
	compactShell: {
		maxHeight: "72%",
	},
	cardSurface: {
		borderTopLeftRadius: radius.xxl,
		borderTopRightRadius: radius.xxl,
		borderCurve: "continuous",
		borderWidth: StyleSheet.hairlineWidth,
		borderBottomWidth: 0,
		overflow: "hidden",
	},
	largeSurface: {
		flex: 1,
	},
	largeBody: {
		flex: 1,
	},
	header: {
		minHeight: 56,
		flexDirection: "row",
		alignItems: "center",
		borderBottomWidth: StyleSheet.hairlineWidth,
		borderBottomColor: "rgba(128, 128, 128, 0.22)",
	},
	headerSide: {
		minWidth: 56,
		minHeight: 56,
		paddingHorizontal: 4,
		alignItems: "center",
		justifyContent: "center",
	},
	headerButton: {
		width: 48,
		height: 48,
		alignItems: "center",
		justifyContent: "center",
	},
	headerTitle: {
		flex: 1,
		textAlign: "center",
		...typography.title,
	},
});
