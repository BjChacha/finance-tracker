/**
 * 入场/退场布局动画：缩放从 0.95 起（绝不从 scale(0) 凭空出现），
 * 缓动统一用强 ease-out 曲线，并遵循系统「减弱动态效果」（退化为瞬切）。
 */
import {
  Easing,
  ReduceMotion,
  withDelay,
  withTiming,
  type EntryExitAnimationFunction,
} from 'react-native-reanimated';
import { motion } from '@/theme/motion';

const EASE_OUT = Easing.bezier(...motion.curve.out);

export function softZoomIn(
  duration: number,
  delay = 0,
): EntryExitAnimationFunction {
  return () => {
    'worklet';
    return {
      initialValues: { opacity: 0, transform: [{ scale: 0.95 }] },
      animations: {
        opacity: withDelay(
          delay,
          withTiming(1, {
            duration,
            easing: EASE_OUT,
            reduceMotion: ReduceMotion.System,
          }),
        ),
        transform: [
          {
            scale: withDelay(
              delay,
              withTiming(1, {
                duration,
                easing: EASE_OUT,
                reduceMotion: ReduceMotion.System,
              }),
            ),
          },
        ],
      },
    };
  };
}

export function softZoomOut(duration: number): EntryExitAnimationFunction {
  return () => {
    'worklet';
    return {
      initialValues: { opacity: 1, transform: [{ scale: 1 }] },
      animations: {
        opacity: withTiming(0, {
          duration,
          easing: EASE_OUT,
          reduceMotion: ReduceMotion.System,
        }),
        transform: [
          {
            scale: withTiming(0.95, {
              duration,
              easing: EASE_OUT,
              reduceMotion: ReduceMotion.System,
            }),
          },
        ],
      },
    };
  };
}
