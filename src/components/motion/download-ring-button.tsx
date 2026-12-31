import { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";
import { Icon } from "@/components/Icon";
import { useMotionActive } from "@/lib/use-motion-active";
import { motion, useTheme } from "@/theme";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export type DownloadRingState = "idle" | "downloading" | "done";

type Props = {
  state: DownloadRingState;
  /** 下载进度 [0, 1]；null 表示未知总大小（不定进度） */
  progress: number | null;
  idleLabel: string;
  progressText?: string;
  cancelHint?: string;
  paused?: boolean;
  onStart: () => void;
  onCancel: () => void;
  testID?: string;
};

const BUTTON_HEIGHT = 50;
const IDLE_WIDTH = 220;
const RING_DIAMETER = 50;
const SVG_SIZE = 40;
const RADIUS = 16;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * 原地变形的下载进度环按钮：
 * idle 态为胶囊按钮 -> downloading 原地收窄为可点击取消的环形进度 -> done 态弹入对勾。
 */
export function DownloadRingButton({
  state,
  progress,
  idleLabel,
  progressText,
  cancelHint,
  paused = false,
  onStart,
  onCancel,
  testID,
}: Props) {
  const { colors } = useTheme();
  const motionActive = useMotionActive({ paused });
  const width = useSharedValue(state === "idle" ? IDLE_WIDTH : RING_DIAMETER);
  const progressValue = useSharedValue(progress ?? 0.28);
  const spin = useSharedValue(0);
  const doneScale = useSharedValue(state === "done" ? 1 : 0.4);

  const indeterminate = state === "downloading" && progress === null;

  useEffect(() => {
    const targetWidth = state === "idle" ? IDLE_WIDTH : RING_DIAMETER;
    width.value = withSpring(targetWidth, motion.spring.snappy);
    if (state === "done") {
      doneScale.value = 0.4;
      doneScale.value = withSpring(1, motion.spring.bouncy);
    } else {
      doneScale.value = 0.4;
    }
  }, [doneScale, state, width]);

  useEffect(() => {
    if (state !== "downloading") {
      progressValue.value = 0;
      return;
    }
    if (progress === null) {
      progressValue.value = 0.28;
      return;
    }
    const clamped = Math.min(1, Math.max(0, progress));
    progressValue.value = withTiming(clamped, {
      duration: motion.fast,
      easing: Easing.bezier(...motion.curve.out),
      reduceMotion: ReduceMotion.System,
    });
  }, [progress, progressValue, state]);

  useEffect(() => {
    if (!indeterminate || !motionActive) {
      cancelAnimation(spin);
      spin.value = 0;
      return;
    }
    spin.value = 0;
    spin.value = withRepeat(
      withTiming(360, {
        duration: 900,
        easing: Easing.linear,
        reduceMotion: ReduceMotion.System,
      }),
      -1,
      false,
    );
    return () => cancelAnimation(spin);
  }, [indeterminate, motionActive, spin]);

  const shellStyle = useAnimatedStyle(() => ({
    width: width.value,
  }));

  const spinStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${spin.value}deg` }],
  }));

  const doneStyle = useAnimatedStyle(() => ({
    transform: [{ scale: doneScale.value }],
  }));

  const arcProps = useAnimatedProps(() => ({
    strokeDashoffset: CIRCUMFERENCE * (1 - progressValue.value),
  }));

  const backgroundColor =
    state === "done"
      ? colors.income
      : state === "downloading"
        ? colors.raised ?? colors.card
        : colors.primary;

  const borderColor =
    state === "downloading" ? colors.border : "transparent";

  return (
    <View style={styles.root}>
      <Animated.View
        style={[
          styles.shell,
          { backgroundColor, borderColor },
          shellStyle,
        ]}
      >
        <Pressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={
            state === "downloading"
              ? cancelHint ?? idleLabel
              : idleLabel
          }
          disabled={state === "done"}
          onPress={state === "downloading" ? onCancel : onStart}
          style={({ pressed }) => [
            styles.pressable,
            pressed && state !== "done" && { opacity: 0.85 },
          ]}
        >
          {state === "idle" ? (
            <View style={styles.idleRow}>
              <Icon name="download" size={18} color={colors.onPrimary} />
              <Text style={[styles.idleText, { color: colors.onPrimary }]}>
                {idleLabel}
              </Text>
            </View>
          ) : null}

          {state === "downloading" ? (
            <View style={styles.ringWrap}>
              <Animated.View style={[styles.svgHolder, indeterminate && spinStyle]}>
                <Svg width={SVG_SIZE} height={SVG_SIZE}>
                  <Circle
                    cx={SVG_SIZE / 2}
                    cy={SVG_SIZE / 2}
                    r={RADIUS}
                    stroke={colors.rail ?? colors.border}
                    strokeWidth={3}
                    fill="none"
                  />
                  <AnimatedCircle
                    cx={SVG_SIZE / 2}
                    cy={SVG_SIZE / 2}
                    r={RADIUS}
                    stroke={colors.primary}
                    strokeWidth={3}
                    strokeLinecap="round"
                    strokeDasharray={CIRCUMFERENCE}
                    fill="none"
                    transform={`rotate(-90 ${SVG_SIZE / 2} ${SVG_SIZE / 2})`}
                    animatedProps={arcProps}
                  />
                </Svg>
              </Animated.View>
              <Icon name="x" size={14} color={colors.text} />
            </View>
          ) : null}

          {state === "done" ? (
            <Animated.View style={doneStyle}>
              <Icon name="check" size={22} color="#FFFFFF" />
            </Animated.View>
          ) : null}
        </Pressable>
      </Animated.View>

      {state === "downloading" && (progressText || cancelHint) ? (
        <Text style={[styles.caption, { color: colors.textSecondary }]}>
          {[progressText, cancelHint].filter(Boolean).join(" · ")}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: "center",
    gap: 8,
  },
  shell: {
    height: BUTTON_HEIGHT,
    borderRadius: BUTTON_HEIGHT / 2,
    borderWidth: 1,
    overflow: "hidden",
  },
  pressable: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  idleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 20,
  },
  idleText: {
    fontSize: 15,
    fontWeight: "600",
  },
  ringWrap: {
    width: SVG_SIZE,
    height: SVG_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  svgHolder: {
    position: "absolute",
    width: SVG_SIZE,
    height: SVG_SIZE,
  },
  caption: {
    fontSize: 12,
    textAlign: "center",
  },
});
