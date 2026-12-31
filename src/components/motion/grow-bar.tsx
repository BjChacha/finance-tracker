import { useEffect, useRef } from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { motion } from '@/theme';

type Props = {
  /** 目标百分比（0..100），内部夹紧 */
  percent: number;
  color: string;
  height: number;
  /** 最小可见宽度占比，保证极小值也有可见色条 */
  minPercent?: number;
  /** 轨道底色；不传用半透明主色 */
  trackColor?: string;
  delay?: number;
  style?: StyleProp<ViewStyle>;
};

/**
 * 弹簧增长条：用于占比条/排行条等「数值 → 长度」表达。
 * 数值变化时从当前长度平滑过渡到新长度；系统减弱动态效果时直接到位。
 */
export function GrowBar({
  percent,
  color,
  height,
  minPercent = 2,
  trackColor,
  delay = 0,
  style,
}: Props) {
  const clamped = Math.min(100, Math.max(minPercent, Number.isFinite(percent) ? percent : 0));
  const ratio = useSharedValue(0);
  const mounted = useRef(false);

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      ratio.value = withDelay(
        delay,
        withTiming(clamped / 100, {
          duration: motion.base * 2,
          easing: Easing.bezier(...motion.curve.out),
          reduceMotion: ReduceMotion.System,
        }),
      );
      return;
    }
    ratio.value = withSpring(clamped / 100, motion.spring.gentle);
  }, [clamped, delay, ratio]);

  const fillStyle = useAnimatedStyle(() => ({
    width: `${ratio.value * 100}%`,
  }));

  return (
    <Animated.View
      style={[
        {
          height,
          borderRadius: height / 2,
          overflow: 'hidden',
          backgroundColor: trackColor ?? 'transparent',
        },
        style,
      ]}
    >
      <Animated.View
        style={[
          { height, borderRadius: height / 2, backgroundColor: color },
          fillStyle,
        ]}
      />
    </Animated.View>
  );
}
