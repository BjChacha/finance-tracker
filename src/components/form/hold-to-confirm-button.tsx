import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { Icon, type IconName } from "@/components/Icon";
import { showDialog } from "@/components/dialog";
import { zh } from "@/i18n/zh";
import { fireSelectionHaptic } from "@/lib/haptics";
import { motion, useTheme, withAlpha } from "@/theme";
import { formLabels } from "./labels";
import {
  INITIAL_HOLD_STATE,
  reduceHoldToConfirm,
  type HoldCommand,
  type HoldState,
} from "./hold-to-confirm-machine";

type Props = {
  label: string;
  holdingLabel?: string;
  shortTapHint: string;
  durationMs?: number;
  tone?: "danger" | "primary";
  icon?: IconName;
  disabled?: boolean;
  busy?: boolean;
  onConfirm: () => void | Promise<unknown>;
  testID?: string;
};

/**
 * 长按蓄力确认按钮：用于不可逆或高风险操作。
 * 提前松手会弹簧回弹并提示长按；蓄力过 80% 轻微颤动，满格时触发轻震并防重执行。
 */
export function HoldToConfirmButton({
  label,
  holdingLabel,
  shortTapHint,
  durationMs = motion.hold.confirmMs,
  tone = "danger",
  icon = "rotate-ccw",
  disabled = false,
  busy = false,
  onConfirm,
  testID,
}: Props) {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const [holding, setHolding] = useState(false);
  const [hintVisible, setHintVisible] = useState(false);
  const [running, setRunning] = useState(false);

  const stateRef = useRef<HoldState>(INITIAL_HOLD_STATE);
  const confirmLockRef = useRef(false);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tremorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const completeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;

  const fillProgress = useSharedValue(0);
  const pressScale = useSharedValue(1);
  const tremorX = useSharedValue(0);

  const isBusy = busy || running;
  const unavailable = disabled || isBusy;

  const toneColor = tone === "danger" ? colors.expense : colors.primary;
  const onToneColor = tone === "danger" ? "#FFFFFF" : colors.onPrimary;
  const activeText = holding ? (holdingLabel ?? label) : label;

  const clearHoldTimers = useCallback(() => {
    if (tremorTimerRef.current) {
      clearTimeout(tremorTimerRef.current);
      tremorTimerRef.current = null;
    }
    if (completeTimerRef.current) {
      clearTimeout(completeTimerRef.current);
      completeTimerRef.current = null;
    }
  }, []);

  const stopMotion = useCallback(() => {
    cancelAnimation(fillProgress);
    cancelAnimation(tremorX);
    tremorX.value = 0;
  }, [fillProgress, tremorX]);

  const executeConfirm = useCallback(async () => {
    if (confirmLockRef.current) return;
    confirmLockRef.current = true;
    setRunning(true);
    try {
      await onConfirmRef.current();
    } catch (error) {
      showDialog(
        zh.common.error,
        error instanceof Error ? error.message : formLabels.saveFailed,
      );
    } finally {
      confirmLockRef.current = false;
      setRunning(false);
      stateRef.current = reduceHoldToConfirm(stateRef.current, {
        type: "RESET",
      }).state;
      fillProgress.value = 0;
      setHolding(false);
    }
  }, [fillProgress]);

  const applyCommands = useCallback(
    (commands: readonly HoldCommand[]) => {
      for (const command of commands) {
        switch (command.type) {
          case "START_FILL": {
            setHolding(true);
            setHintVisible(false);
            clearHoldTimers();
            stopMotion();
            pressScale.value = withTiming(0.97, {
              duration: motion.press,
              easing: Easing.out(Easing.cubic),
              reduceMotion: ReduceMotion.System,
            });
            fillProgress.value = withTiming(1, {
              duration: durationMs,
              easing: Easing.bezier(0.45, 0, 0.6, 1),
              reduceMotion: ReduceMotion.System,
            });
            if (!reducedMotion) {
              tremorTimerRef.current = setTimeout(() => {
                if (stateRef.current.phase !== "holding") return;
                tremorX.value = withRepeat(
                  withSequence(
                    withTiming(-1, { duration: 45 }),
                    withTiming(1, { duration: 45 }),
                  ),
                  -1,
                  true,
                );
              }, Math.round(durationMs * motion.hold.tremorStart));
            }
            completeTimerRef.current = setTimeout(() => {
              const res = reduceHoldToConfirm(stateRef.current, {
                type: "TICK",
                progress: 1,
              });
              stateRef.current = res.state;
              applyCommands(res.commands);
            }, durationMs);
            break;
          }
          case "REBOUND": {
            setHolding(false);
            clearHoldTimers();
            stopMotion();
            pressScale.value = withSpring(1, motion.spring.snappy);
            fillProgress.value = withSpring(0, motion.spring.snappy);
            break;
          }
          case "SHOW_SHORT_TAP_HINT": {
            setHintVisible(true);
            if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
            hintTimerRef.current = setTimeout(() => setHintVisible(false), 1800);
            break;
          }
          case "CONFIRM": {
            setHolding(false);
            clearHoldTimers();
            cancelAnimation(tremorX);
            tremorX.value = 0;
            fillProgress.value = 1;
            pressScale.value = withSpring(1, motion.spring.bouncy);
            fireSelectionHaptic();
            void executeConfirm();
            break;
          }
        }
      }
    },
    [
      clearHoldTimers,
      durationMs,
      executeConfirm,
      fillProgress,
      pressScale,
      reducedMotion,
      stopMotion,
      tremorX,
    ],
  );

  const dispatch = useCallback(
    (event: Parameters<typeof reduceHoldToConfirm>[1]) => {
      const result = reduceHoldToConfirm(stateRef.current, event);
      stateRef.current = result.state;
      applyCommands(result.commands);
    },
    [applyCommands],
  );

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") dispatch({ type: "CANCEL" });
    });
    return () => {
      subscription.remove();
      clearHoldTimers();
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
      stopMotion();
    };
  }, [clearHoldTimers, dispatch, stopMotion]);

  const containerStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }, { translateX: tremorX.value }],
  }));

  const fillClipStyle = useAnimatedStyle(() => ({
    width: width * fillProgress.value,
  }));

  return (
    <View style={styles.wrapper}>
      <Animated.View style={containerStyle}>
        <Pressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={isBusy ? formLabels.saving : label}
          accessibilityHint={shortTapHint}
          accessibilityState={{ disabled: unavailable, busy: isBusy }}
          accessibilityActions={[{ name: "activate", label }]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === "activate" && !unavailable) {
              fireSelectionHaptic();
              void executeConfirm();
            }
          }}
          disabled={unavailable}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          onPressIn={() =>
            dispatch({
              type: "PRESS_IN",
              nowMs: Date.now(),
              disabled: unavailable,
            })
          }
          onPressOut={() =>
            dispatch({ type: "PRESS_OUT", nowMs: Date.now() })
          }
          style={[
            styles.button,
            {
              borderColor: withAlpha(toneColor, 0.45),
              backgroundColor: withAlpha(toneColor, 0.1),
              opacity: disabled && !isBusy ? 0.45 : 1,
            },
          ]}
        >
          <View style={styles.contentRow}>
            {isBusy ? (
              <ActivityIndicator color={toneColor} />
            ) : (
              <Icon name={icon} size={18} color={toneColor} />
            )}
            <Text style={[styles.label, { color: toneColor }]}>
              {isBusy ? formLabels.saving : activeText}
            </Text>
          </View>

          {width > 0 && (
            <Animated.View
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[
                styles.fillClip,
                { backgroundColor: toneColor },
                fillClipStyle,
              ]}
            >
              <View style={[styles.fillInner, { width }]}>
                <Icon name={icon} size={18} color={onToneColor} />
                <Text style={[styles.label, { color: onToneColor }]}>
                  {activeText}
                </Text>
              </View>
            </Animated.View>
          )}
        </Pressable>
      </Animated.View>
      {hintVisible ? (
        <Text style={[styles.hint, { color: colors.textSecondary }]}>
          {shortTapHint}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: 6 },
  button: {
    position: "relative",
    minHeight: 52,
    borderRadius: 16,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  contentRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 18,
  },
  fillClip: {
    position: "absolute",
    top: 0,
    left: 0,
    bottom: 0,
    overflow: "hidden",
    justifyContent: "center",
  },
  fillInner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 18,
  },
  label: {
    fontSize: 15,
    fontWeight: "700",
    textAlign: "center",
  },
  hint: {
    fontSize: 12,
    textAlign: "center",
  },
});
