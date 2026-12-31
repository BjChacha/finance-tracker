import { useCallback } from "react";
import {
  Easing,
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { fireSelectionHaptic } from "@/lib/haptics";
import { motion } from "@/theme";

/**
 * 校验失败时的水平轻抖反馈（参考 UI Moments Code Shake）：
 * 同步触发轻震提示；开启系统减弱动态效果时跳过水平位移。
 */
export function useShakeAnimation() {
  const offset = useSharedValue(0);
  const reducedMotion = useReducedMotion();

  const trigger = useCallback(() => {
    fireSelectionHaptic();
    if (reducedMotion) return;
    cancelAnimation(offset);
    const amp = motion.shake?.amplitude ?? 8;
    const step = Math.max(24, Math.round((motion.shake?.duration ?? 360) / 6));
    offset.value = withSequence(
      withTiming(-amp, { duration: step, reduceMotion: ReduceMotion.System }),
      withTiming(amp * 0.85, { duration: step, reduceMotion: ReduceMotion.System }),
      withTiming(-amp * 0.65, { duration: step, reduceMotion: ReduceMotion.System }),
      withTiming(amp * 0.35, { duration: step, reduceMotion: ReduceMotion.System }),
      withTiming(0, {
        duration: step * 2,
        easing: Easing.bezier(...motion.curve.out),
        reduceMotion: ReduceMotion.System,
      }),
    );
  }, [offset, reducedMotion]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: offset.value }],
  }));

  return { animatedStyle, trigger };
}
