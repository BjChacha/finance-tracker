import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";
import { useRouter } from "expo-router";
import { Icon } from "@/components/Icon";
import { FLOATING_TAB_BAR_ACTION_SIZE } from "@/components/navigation/floating-tab-bar";
import { fireSelectionHaptic } from "@/lib/haptics";
import { isQuickKeypadAvailable, openKeypad } from "@/lib/quickKeypad";
import { elevation } from "@/theme/tokens";
import { motion, useTheme } from "@/theme";
import { dashboardText as copy } from "./labels";
import naturalCopy from "@/features/transactions/natural-language/labels.json";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const RING_SIZE = FLOATING_TAB_BAR_ACTION_SIZE + 4;
const RING_RADIUS = 19;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const HOLD_GRACE_MS = 120;

export function AddTransactionButton() {
  const router = useRouter();
  const { colors } = useTheme();
  const opening = useRef(false);
  const longPressed = useRef(false);
  const graceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [holdingHint, setHoldingHint] = useState(false);

  const scale = useSharedValue(1);
  const ringProgress = useSharedValue(0);

  const pressDuration = motion.press ?? 45;
  const quickEntryMs = motion.hold?.quickEntryMs ?? 380;
  const snappySpring = motion.spring?.snappy ?? {
    damping: 18,
    stiffness: 320,
    mass: 0.8,
  };

  const feedback = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));

  const ringProps = useAnimatedProps(() => ({
    strokeDashoffset: RING_CIRCUMFERENCE * (1 - ringProgress.value),
    opacity: ringProgress.value > 0.01 ? 1 : 0,
  }));

  const clearHoldVisual = useCallback(
    (snapZero = false) => {
      if (graceTimerRef.current) {
        clearTimeout(graceTimerRef.current);
        graceTimerRef.current = null;
      }
      setHoldingHint(false);
      cancelAnimation(ringProgress);
      ringProgress.value = snapZero ? 0 : withSpring(0, snappySpring);
    },
    [ringProgress, snappySpring],
  );

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") {
        clearHoldVisual(true);
        scale.set(1);
      }
    });
    return () => {
      subscription.remove();
      if (graceTimerRef.current) clearTimeout(graceTimerRef.current);
    };
  }, [clearHoldVisual, scale]);

  const open = async () => {
    if (Platform.OS !== "android" || !isQuickKeypadAvailable()) {
      router.push("/add-transaction");
      return;
    }
    try {
      const result = await openKeypad();
      if (!result) return;
      // 正数默认支出不锁定类型（仍可被预测）；负数（按 +/- 切收入）显式传入 type
      const params: { amount: string; currency: string; type?: "income" } = {
        amount: String(Math.abs(result.amountCents)),
        currency: result.currency,
      };
      if (result.amountCents < 0) params.type = "income";
      router.push({
        pathname: "/add-transaction",
        params,
      });
    } catch {
      router.push("/add-transaction");
    }
  };

  const openText = () => {
    if (Platform.OS !== "android") return;
    longPressed.current = true;
    fireSelectionHaptic();
    if (graceTimerRef.current) {
      clearTimeout(graceTimerRef.current);
      graceTimerRef.current = null;
    }
    setHoldingHint(false);
    ringProgress.value = 1;
    router.push({
      pathname: "/natural-language-transaction",
      params: { source: "app" },
    });
  };

  return (
    <View style={styles.root}>
      {holdingHint && Platform.OS === "android" ? (
        <View
          pointerEvents="none"
          style={[
            styles.hintPill,
            {
              backgroundColor: colors.card ?? colors.background,
              borderColor: colors.border ?? colors.primary,
            },
          ]}
        >
          <Icon name="sparkles" size={12} color={colors.primary} />
          <Text
            numberOfLines={1}
            style={[styles.hintText, { color: colors.text ?? colors.primary }]}
          >
            {naturalCopy.title}
          </Text>
        </View>
      ) : null}

      <AnimatedPressable
        accessibilityRole="button"
        accessibilityLabel={copy.add}
        accessibilityHint={
          Platform.OS === "android" ? naturalCopy.entryHint : undefined
        }
        accessibilityActions={
          Platform.OS === "android"
            ? [{ name: "longpress", label: naturalCopy.title }]
            : undefined
        }
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "longpress") void openText();
        }}
        onLongPress={
          Platform.OS === "android"
            ? () => {
                void openText();
              }
            : undefined
        }
        onPress={() => {
          if (opening.current || longPressed.current) return;
          opening.current = true;
          void open().finally(() => {
            opening.current = false;
          });
        }}
        onPressIn={() => {
          longPressed.current = false;
          scale.set(
            withTiming(0.92, {
              duration: pressDuration,
              easing: Easing.bezier(...motion.curve.out),
              reduceMotion: ReduceMotion.System,
            }),
          );
          if (Platform.OS === "android") {
            if (graceTimerRef.current) clearTimeout(graceTimerRef.current);
            graceTimerRef.current = setTimeout(() => {
              graceTimerRef.current = null;
              if (longPressed.current) return;
              setHoldingHint(true);
              ringProgress.value = withTiming(1, {
                duration: quickEntryMs,
                easing: Easing.linear,
                reduceMotion: ReduceMotion.System,
              });
            }, HOLD_GRACE_MS);
          }
        }}
        onPressOut={() => {
          scale.set(withSpring(1, snappySpring));
          clearHoldVisual(longPressed.current);
        }}
        hitSlop={10}
        style={[
          styles.button,
          {
            backgroundColor: colors.selection,
          },
          feedback,
        ]}
      >
        {Platform.OS === "android" && (
          <View pointerEvents="none" style={styles.ringOverlay}>
            <Svg width={RING_SIZE} height={RING_SIZE}>
              <AnimatedCircle
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RING_RADIUS}
                stroke={colors.primary}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                fill="none"
                transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
                animatedProps={ringProps}
              />
            </Svg>
          </View>
        )}
        <Icon name="plus" size={20} color={colors.primary} />
      </AnimatedPressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
  },
  button: {
    width: FLOATING_TAB_BAR_ACTION_SIZE,
    height: FLOATING_TAB_BAR_ACTION_SIZE,
    borderRadius: FLOATING_TAB_BAR_ACTION_SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  ringOverlay: {
    position: "absolute",
    width: RING_SIZE,
    height: RING_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  hintPill: {
    position: "absolute",
    bottom: FLOATING_TAB_BAR_ACTION_SIZE + 14,
    right: -4,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: elevation.raised,
  },
  hintText: {
    fontSize: 12,
    fontWeight: "600",
  },
});
