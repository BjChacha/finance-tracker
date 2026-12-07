import { useEffect } from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  FadeInDown,
  FadeOut,
  ReduceMotion,
} from 'react-native-reanimated';
import { motion } from '@/theme';

type Props = {
  /** 列表项在组内的序号，用于错峰入场 */
  index: number;
  children: React.ReactNode;
  /** 每项额外延迟（毫秒） */
  stagger?: number;
  /** 延迟上限，避免长列表尾部等待过久 */
  maxDelay?: number;
  enabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * 列表项错峰入场：统一管理「依次浮现」时序与减弱动态效果降级。
 */
export function StaggerItem({
  index,
  children,
  stagger = 40,
  maxDelay = 240,
  enabled = true,
  style,
}: Props) {
  const delay = Math.min(index * stagger, maxDelay);

  return (
    <Animated.View
      entering={
        enabled
          ? FadeInDown.duration(motion.base)
              .delay(delay)
              .reduceMotion(ReduceMotion.System)
          : undefined
      }
      exiting={FadeOut.duration(motion.fast).reduceMotion(ReduceMotion.System)}
      style={style}
    >
      {children}
    </Animated.View>
  );
}
