import { useCallback, useRef } from 'react';
import {
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { motion } from '@/theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type Props = Omit<PressableProps, 'style'> & {
  style?: StyleProp<ViewStyle>;
  pressedScale?: number;
  children?: React.ReactNode;
};

/**
 * 统一的按压手感：45ms 快速下沉 + 弹簧回弹。
 * 传 `disabled` 时不触发位移，保持与原生 Pressable 一致的行为。
 */
export function ScalePressable({
  style,
  pressedScale = 0.97,
  disabled,
  onPressIn,
  onPressOut,
  children,
  ...rest
}: Props) {
  const scale = useSharedValue(1);
  const pressed = useRef(false);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));

  const handlePressIn = useCallback<NonNullable<PressableProps['onPressIn']>>(
    (event) => {
      pressed.current = true;
      scale.set(
        withTiming(pressedScale, {
          duration: motion.press,
          easing: Easing.bezier(...motion.curve.out),
          reduceMotion: ReduceMotion.System,
        }),
      );
      onPressIn?.(event);
    },
    [onPressIn, pressedScale, scale],
  );

  const handlePressOut = useCallback<NonNullable<PressableProps['onPressOut']>>(
    (event) => {
      if (pressed.current) {
        pressed.current = false;
        scale.set(
          withSpring(1, {
            ...motion.spring.snappy,
            reduceMotion: ReduceMotion.System,
          }),
        );
      }
      onPressOut?.(event);
    },
    [onPressOut, scale],
  );

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={[style, animatedStyle]}
    >
      {children}
    </AnimatedPressable>
  );
}
