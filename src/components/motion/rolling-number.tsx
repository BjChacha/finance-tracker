import { memo, useEffect, useRef, useState } from "react";
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { motion } from "@/theme";

/**
 * 滚轮字条：0-9 后再补一个 0（索引 10）用于 9→0 / 0→9 的循环过渡。
 * 旧实现铺了 0-9 两整圈（20 个 Text），单个金额的每个数字位都常驻 20 个原生文本节点，
 * 首屏 + 周期切换时一次挂载上百个节点；实际上只有进位/借位的那一位需要 10 号槽，
 * 相邻数字变化直接滚到目标即可，因此压缩为 11 个，节点数近乎减半。
 */
const DIGIT_STRIP = [
  "0", "1", "2", "3", "4", "5", "6", "7", "8", "9",
  "0",
] as const;

const MAX_ANIMATED_LENGTH = 14;

type DigitWheelProps = {
  digit: number;
  direction: -1 | 0 | 1;
  width: number;
  lineHeight: number;
  textStyle: TextStyle;
};

const DigitWheel = memo(function DigitWheel({
  digit,
  direction,
  width,
  lineHeight,
  textStyle,
}: DigitWheelProps) {
  const slot = useSharedValue(digit);
  const prevDigitRef = useRef(digit);

  useEffect(() => {
    const prev = prevDigitRef.current;
    if (prev === digit) return;
    prevDigitRef.current = digit;

    cancelAnimation(slot);
    const current = ((slot.value % 10) + 10) % 10;

    if (direction > 0 && prev === 9 && digit === 0) {
      // 递增进位：9 → （额外槽 0）→ 0
      slot.value = 9;
      slot.value = withSpring(10, motion.spring.gentle, (finished) => {
        if (finished) slot.value = 0;
      });
    } else if (direction < 0 && prev === 0 && digit === 9) {
      // 递减借位：0（额外槽）→ 9
      slot.value = 10;
      slot.value = withSpring(9, motion.spring.gentle);
    } else {
      slot.value = current;
      slot.value = withSpring(digit, motion.spring.gentle);
    }
  }, [digit, direction, slot]);

  const stripStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -slot.value * lineHeight }],
  }));

  return (
    <View style={{ width, height: lineHeight, overflow: "hidden" }}>
      <Animated.View style={stripStyle}>
        {DIGIT_STRIP.map((glyph, index) => (
          <Text
            key={index}
            allowFontScaling={false}
            style={[
              textStyle,
              {
                width,
                height: lineHeight,
                lineHeight,
                textAlign: "center",
              },
            ]}
          >
            {glyph}
          </Text>
        ))}
      </Animated.View>
    </View>
  );
});

type Props = {
  /** 原始数值（分），仅用于判定整体增减方向 */
  value: number;
  /** 已格式化的完整金额字符串 */
  formatted: string;
  fontSize: number;
  lineHeight?: number;
  fontWeight?: TextStyle["fontWeight"];
  letterSpacing?: number;
  color: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  selectable?: boolean;
  testID?: string;
};

/**
 * 滚轮数字：用于仪表盘指标切换与周期切换的大金额展示。
 * 按数值增减方向逐位滚动（9↔0 方向一致），开启系统减弱动态效果时退化为静态文本。
 */
export function RollingNumber({
  value,
  formatted,
  fontSize,
  lineHeight = Math.round(fontSize * 1.2),
  fontWeight = "600",
  letterSpacing,
  color,
  style,
  accessibilityLabel,
  selectable = false,
  testID,
}: Props) {
  const reducedMotion = useReducedMotion();
  const [digitWidth, setDigitWidth] = useState<number | null>(null);
  const prevValueRef = useRef(value);
  const direction: -1 | 0 | 1 =
    value > prevValueRef.current ? 1 : value < prevValueRef.current ? -1 : 0;

  useEffect(() => {
    prevValueRef.current = value;
  }, [value]);

  const baseTextStyle: TextStyle = {
    fontSize,
    fontWeight,
    letterSpacing,
    color,
    fontVariant: ["tabular-nums"],
  };

  const canRoll =
    !reducedMotion &&
    digitWidth !== null &&
    formatted.length > 0 &&
    formatted.length <= MAX_ANIMATED_LENGTH;

  if (!canRoll) {
    return (
      <View style={[styles.fallbackWrap, style]}>
        {!reducedMotion &&
          digitWidth === null &&
          formatted.length <= MAX_ANIMATED_LENGTH && (
            <Text
              aria-hidden
              allowFontScaling={false}
              style={[baseTextStyle, styles.measureSample]}
              onLayout={(event) => {
                const measured = Math.ceil(event.nativeEvent.layout.width);
                if (measured > 0) setDigitWidth(measured);
              }}
            >
              8
            </Text>
          )}
        <Text
          testID={testID}
          selectable={selectable}
          numberOfLines={1}
          adjustsFontSizeToFit
          accessibilityLabel={accessibilityLabel ?? formatted}
          style={[baseTextStyle, { lineHeight }]}
        >
          {formatted}
        </Text>
      </View>
    );
  }

  const chars = Array.from(formatted);
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={accessibilityLabel ?? formatted}
      style={[styles.row, { height: lineHeight }, style]}
    >
      <View
        style={styles.row}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {chars.map((char, index) => {
          const rtlKey = `rtl-${chars.length - 1 - index}`;
          if (char >= "0" && char <= "9") {
            return (
              <DigitWheel
                key={rtlKey}
                digit={Number(char)}
                direction={direction}
                width={digitWidth}
                lineHeight={lineHeight}
                textStyle={baseTextStyle}
              />
            );
          }
          return (
            <Text
              key={`${rtlKey}-${char}`}
              allowFontScaling={false}
              style={[baseTextStyle, { height: lineHeight, lineHeight }]}
            >
              {char}
            </Text>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fallbackWrap: {
    position: "relative",
  },
  measureSample: {
    position: "absolute",
    opacity: 0,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
  },
});
