import { useReducedMotion } from 'react-native-reanimated';
import { motion } from '@/theme';

/**
 * gifted-charts 自带绘制动画的开关与时长：
 * 系统开启「减弱动态效果」时关闭，避免无谓的逐帧重绘。
 */
export function useChartDrawAnimation(durationMs: number = motion.base * 3) {
  const reducedMotion = useReducedMotion();
  return {
    isAnimated: !reducedMotion,
    animationDuration: reducedMotion ? 0 : durationMs,
  };
}
