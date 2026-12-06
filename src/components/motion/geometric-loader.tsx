import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  interpolate,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Circle, Path } from "react-native-svg";
import { useMotionActive } from "@/lib/use-motion-active";
import { useTheme } from "@/theme";
import { withAlpha } from "@/theme/color";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export type GeometricLoaderVariant = "paper-fold" | "signal-return";

type Props = {
  variant: GeometricLoaderVariant;
  size?: number;
  color?: string;
  paused?: boolean;
  accessibilityLabel?: string;
};

const PAPER_LAYERS = [
  { shift: 0.14, phaseOffset: 0.0, alpha: 0.18 },
  { shift: 0.0, phaseOffset: 0.12, alpha: 0.34 },
  { shift: -0.14, phaseOffset: 0.24, alpha: 0.58 },
] as const;

function PaperLeaf({
  phase,
  size,
  color,
  shift,
  phaseOffset,
  alpha,
}: {
  phase: SharedValue<number>;
  size: number;
  color: string;
  shift: number;
  phaseOffset: number;
  alpha: number;
}) {
  const leafStyle = useAnimatedStyle(() => {
    const t = (phase.value + phaseOffset) % 1;
    const lift = interpolate(t, [0, 0.45, 0.72, 1], [0, 1, -0.1, 0]);
    return {
      transform: [
        { translateX: size * (0.06 + 0.04 * lift) },
        { translateY: size * (shift - 0.14 * lift) },
        { rotateZ: `${-34 - 16 * lift}deg` },
        { scaleY: 1 - 0.18 * Math.max(0, lift) },
      ],
    };
  });

  return (
    <Animated.View
      style={[
        styles.paperLeaf,
        {
          width: size * 0.52,
          height: size * 0.62,
          borderRadius: Math.max(3, Math.round(size * 0.1)),
          borderColor: color,
          backgroundColor: withAlpha(color, alpha),
        },
        leafStyle,
      ]}
    />
  );
}

function PaperFoldLoader({
  size,
  color,
  active,
}: {
  size: number;
  color: string;
  active: boolean;
}) {
  const phase = useSharedValue(active ? 0 : 0.25);

  useEffect(() => {
    if (!active) {
      cancelAnimation(phase);
      phase.value = 0.25;
      return;
    }
    phase.value = 0;
    phase.value = withRepeat(
      withTiming(1, {
        duration: 1800,
        easing: Easing.linear,
        reduceMotion: ReduceMotion.System,
      }),
      -1,
      false,
    );
    return () => cancelAnimation(phase);
  }, [active, phase]);

  return (
    <View style={[styles.centerBox, { width: size, height: size }]}>
      {PAPER_LAYERS.map((layer, index) => (
        <PaperLeaf
          key={index}
          phase={phase}
          size={size}
          color={color}
          shift={layer.shift}
          phaseOffset={layer.phaseOffset}
          alpha={layer.alpha}
        />
      ))}
    </View>
  );
}

function SignalReturnLoader({
  size,
  color,
  active,
}: {
  size: number;
  color: string;
  active: boolean;
}) {
  const progress = useSharedValue(active ? 0 : 0.32);

  useEffect(() => {
    if (!active) {
      cancelAnimation(progress);
      progress.value = 0.32;
      return;
    }
    progress.value = 0;
    progress.value = withRepeat(
      withTiming(1, {
        duration: 2100,
        easing: Easing.linear,
        reduceMotion: ReduceMotion.System,
      }),
      -1,
      false,
    );
    return () => cancelAnimation(progress);
  }, [active, progress]);

  const dotProps = useAnimatedProps(() => {
    const t = progress.value;
    const cx = interpolate(
      t,
      [0, 0.08, 0.22, 0.36, 0.48, 0.56, 0.7, 0.84, 0.96, 1],
      [10, 10, 31, 58, 90, 90, 67, 40, 10, 10],
    );
    const cy = interpolate(
      t,
      [0, 0.08, 0.22, 0.36, 0.48, 0.56, 0.7, 0.84, 0.96, 1],
      [62, 62, 62, 29, 29, 40, 40, 73, 73, 62],
    );
    return { cx, cy };
  });

  const startRingProps = useAnimatedProps(() => {
    const pulse = Math.abs(Math.sin(progress.value * Math.PI));
    return {
      r: 5 + pulse * 4,
      opacity: 0.75 - pulse * 0.45,
    };
  });

  const endRingProps = useAnimatedProps(() => {
    const pulse = Math.abs(Math.sin((progress.value + 0.5) * Math.PI));
    return {
      r: 5 + pulse * 4,
      opacity: 0.75 - pulse * 0.45,
    };
  });

  return (
    <View style={[styles.centerBox, { width: size, height: size }]}>
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <Path
          d="M10 62 L31 62 L58 29 L90 29"
          stroke={withAlpha(color, 0.3)}
          strokeWidth={4}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <Path
          d="M90 40 L67 40 L40 73 L10 73"
          stroke={withAlpha(color, 0.3)}
          strokeWidth={4}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <AnimatedCircle
          cx={10}
          cy={67.5}
          stroke={color}
          strokeWidth={2}
          fill="none"
          animatedProps={startRingProps}
        />
        <AnimatedCircle
          cx={90}
          cy={34.5}
          stroke={color}
          strokeWidth={2}
          fill="none"
          animatedProps={endRingProps}
        />
        <AnimatedCircle r={5} fill={color} animatedProps={dotProps} />
      </Svg>
    </View>
  );
}

/**
 * 原创几何加载动效（移植自 UI Moments 的 paper-fold / signal-return 意象）：
 * 自动响应系统减弱动态效果、后台切出与页面失焦暂停。
 */
export function GeometricLoader({
  variant,
  size = 38,
  color,
  paused = false,
  accessibilityLabel,
}: Props) {
  const { colors } = useTheme();
  const motionActive = useMotionActive({ paused });
  const resolvedColor = color ?? colors.primary;

  return (
    <View
      accessible={Boolean(accessibilityLabel)}
      accessibilityRole={accessibilityLabel ? "progressbar" : undefined}
      accessibilityLabel={accessibilityLabel}
      style={[styles.container, { width: size, height: size }]}
    >
      {variant === "paper-fold" ? (
        <PaperFoldLoader size={size} color={resolvedColor} active={motionActive} />
      ) : (
        <SignalReturnLoader size={size} color={resolvedColor} active={motionActive} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
    justifyContent: "center",
  },
  centerBox: {
    alignItems: "center",
    justifyContent: "center",
  },
  paperLeaf: {
    position: "absolute",
    borderWidth: 1,
  },
});
