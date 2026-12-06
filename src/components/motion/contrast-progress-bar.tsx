import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { motion, useTheme } from "@/theme";

type Props = {
  /** 百分比（0..100+，内部夹紧至 0..100） */
  percent: number;
  color: string;
  height?: number;
  /** 可选内嵌文字（如 `68%`）：在进度边缘处自动切换双色反差 */
  label?: string;
  onFillColor?: string;
};

/**
 * 双色反差进度条（参考 UI Moments Tide Progress 的反色裁剪思路）：
 * 轨道采用半透明 `rail` 令牌，填充带柔和弹簧过渡，内嵌文字在进度边界自动反色。
 */
export function ContrastProgressBar({
  percent,
  color,
  height = 8,
  label,
  onFillColor,
}: Props) {
  const { colors } = useTheme();
  const [trackWidth, setTrackWidth] = useState(0);
  const clamped = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0));
  const ratio = clamped / 100;
  const progress = useSharedValue(ratio);

  useEffect(() => {
    progress.value = withSpring(ratio, motion.spring.gentle);
  }, [progress, ratio]);

  const fillStyle = useAnimatedStyle(() => ({
    width: trackWidth > 0 ? trackWidth * progress.value : 0,
  }));

  const fillTextColor = onFillColor ?? colors.onPrimary;

  return (
    <View
      onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
      style={[
        styles.track,
        {
          height,
          borderRadius: height / 2,
          backgroundColor: colors.rail ?? colors.border,
        },
      ]}
    >
      {label ? (
        <View pointerEvents="none" style={[styles.labelLayer, { height }]}>
          <Text style={[styles.labelText, { color: colors.text }]}>{label}</Text>
        </View>
      ) : null}

      {trackWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.fill,
            {
              height,
              borderRadius: height / 2,
              backgroundColor: color,
            },
            fillStyle,
          ]}
        >
          {label ? (
            <View
              style={[styles.labelLayer, { width: trackWidth, height }]}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <Text style={[styles.labelText, { color: fillTextColor }]}>
                {label}
              </Text>
            </View>
          ) : null}
        </Animated.View>
      ) : (
        <View
          pointerEvents="none"
          style={{
            width: `${clamped}%`,
            height,
            borderRadius: height / 2,
            backgroundColor: color,
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    position: "relative",
    width: "100%",
    overflow: "hidden",
    justifyContent: "center",
  },
  fill: {
    position: "absolute",
    top: 0,
    left: 0,
    bottom: 0,
    overflow: "hidden",
  },
  labelLayer: {
    justifyContent: "center",
    alignItems: "center",
  },
  labelText: {
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
});
