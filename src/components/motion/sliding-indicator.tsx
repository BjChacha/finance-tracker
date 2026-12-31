import { useEffect, useRef } from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { motion } from '@/theme';

type Props = {
  /**
   * 视觉状态签名：变化时滑块用弹簧滑到新位置。
   * 传当前选中项的下标即可。
   */
  index: number;
  /** 轨道内容宽度（不含内边距） */
  trackWidth: number;
  /** 每格宽度 */
  itemWidth: number;
  /** 项间间距 */
  gap?: number;
  height: number;
  color: string;
  radius?: number;
  style?: StyleProp<ViewStyle>;
};

/**
 * 滑动指示块：分段控件/页签共用的选中指示器。
 * 下标变化时用弹簧滑到新位置，避免每处各自写一份 useAnimatedStyle。
 */
export function SlidingIndicator({
  index,
  trackWidth,
  itemWidth,
  gap = 0,
  height,
  color,
  radius,
  style,
}: Props) {
  const step = itemWidth + gap;
  const translateX = useSharedValue(index * step);
  const first = useRef(true);

  useEffect(() => {
    const target = index * step;
    if (first.current) {
      first.current = false;
      translateX.value = target;
      return;
    }
    translateX.value = withTiming(target, {
      duration: motion.tab,
      easing: Easing.bezier(...motion.curve.out),
      reduceMotion: ReduceMotion.System,
    });
  }, [index, step, translateX]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  if (trackWidth <= 0 || itemWidth <= 0) return null;

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        {
          position: 'absolute',
          top: 0,
          left: 0,
          width: itemWidth,
          height,
          borderRadius: radius ?? height / 2,
          backgroundColor: color,
        },
        animatedStyle,
        style,
      ]}
    />
  );
}
