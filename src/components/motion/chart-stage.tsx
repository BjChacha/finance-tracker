import { type ReactNode } from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  FadeIn,
  FadeInDown,
  FadeOut,
  ReduceMotion,
} from 'react-native-reanimated';
import { motion } from '@/theme';
import { softZoomIn } from './enter';

export type ChartStageVariant = 'rise' | 'fade' | 'scale';

type Props = {
  children: ReactNode;
  variant?: ChartStageVariant;
  delay?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/**
 * 图表进出场容器：所有图表统一从这里取入场/退场动画。
 *
 * - 挂载（数据到位）时播放入场；卸载（数据被清空/进入空态）时播放退场。
 * - 时长收敛到 motion tokens，并遵循系统「减弱动态效果」（退化为瞬切）。
 * - **不按数据签名 remount**：同组件内的数据更新交由图表自身的绘制动画处理，
 *   避免退场期间新旧两份内容同时在树里（会破坏读屏与测试的唯一定位）。
 */
export function ChartStage({
  children,
  variant = 'rise',
  delay = 0,
  style,
  testID,
}: Props) {
  const entering =
    variant === 'rise'
      ? FadeInDown.duration(motion.base).delay(delay).reduceMotion(ReduceMotion.System)
      : variant === 'scale'
        ? softZoomIn(motion.base, delay)
        : FadeIn.duration(motion.base).delay(delay).reduceMotion(ReduceMotion.System);

  return (
    <Animated.View
      testID={testID}
      entering={entering}
      exiting={FadeOut.duration(motion.exit).reduceMotion(ReduceMotion.System)}
      style={style}
    >
      {children}
    </Animated.View>
  );
}
