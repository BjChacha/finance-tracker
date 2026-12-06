import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { fireSelectionHaptic } from "@/lib/haptics";
import { motion, rubberBand, useTheme, withAlpha } from "@/theme";

type Props<T extends string | number> = {
  options: readonly T[];
  value: T;
  onChange: (next: T) => void;
  formatLabel?: (option: T) => string;
  accessibilityLabel?: string;
  testID?: string;
};

const TRACK_HEIGHT = 36;
const THUMB_REST_WIDTH = 40;
const THUMB_DRAG_WIDTH = 48;
const THUMB_HEIGHT = 30;
const TRACK_PADDING = 3;

/**
 * 离散档位刻度滑块（移植自 UI Moments Notch Slider）：
 * 支持横向拖动吸附与直接点选，跨过刻度触发轻震，拖动时滑块加宽、当前标签抬起。
 */
export function NotchSlider<T extends string | number>({
  options,
  value,
  onChange,
  formatLabel = (v) => String(v),
  accessibilityLabel,
  testID,
}: Props<T>) {
  const { colors } = useTheme();
  const [trackWidth, setTrackWidth] = useState(0);

  const selectedIndex = Math.max(
    0,
    options.findIndex((item) => item === value),
  );
  const count = Math.max(1, options.length);
  const travel = Math.max(0, trackWidth - TRACK_PADDING * 2 - THUMB_REST_WIDTH);
  const step = count > 1 ? travel / (count - 1) : 0;

  const thumbX = useSharedValue(selectedIndex * step);
  const dragging = useSharedValue(0);
  const dragStartX = useSharedValue(0);
  const lastIndex = useSharedValue(selectedIndex);
  const lastCommittedRef = useRef(selectedIndex);

  useEffect(() => {
    lastCommittedRef.current = selectedIndex;
    lastIndex.value = selectedIndex;
    if (dragging.value === 0) {
      thumbX.value = withSpring(selectedIndex * step, motion.spring.snappy);
    }
  }, [dragging, lastIndex, selectedIndex, step, thumbX]);

  const commitIndex = useCallback(
    (index: number, haptic: boolean) => {
      const safeIndex = Math.min(options.length - 1, Math.max(0, index));
      const option = options[safeIndex];
      if (option === undefined) return;
      if (lastCommittedRef.current !== safeIndex) {
        lastCommittedRef.current = safeIndex;
        if (haptic) fireSelectionHaptic();
        onChange(option);
      }
    },
    [onChange, options],
  );

  const pan = Gesture.Pan()
    .enabled(trackWidth > 0 && count > 1)
    .activeOffsetX([-6, 6])
    .failOffsetY([-10, 10])
    .onStart(() => {
      cancelAnimation(thumbX);
      dragging.value = 1;
      dragStartX.value = thumbX.value;
    })
    .onUpdate((event) => {
      if (travel <= 0 || step <= 0) return;
      const raw = dragStartX.value + event.translationX;
      thumbX.value = rubberBand(raw, 0, travel, 14);
      const nearest = Math.min(
        count - 1,
        Math.max(0, Math.round(thumbX.value / step)),
      );
      if (nearest !== lastIndex.value) {
        lastIndex.value = nearest;
        scheduleOnRN(commitIndex, nearest, true);
      }
    })
    .onEnd(() => {
      dragging.value = 0;
      const nearest =
        step > 0
          ? Math.min(count - 1, Math.max(0, Math.round(thumbX.value / step)))
          : 0;
      lastIndex.value = nearest;
      thumbX.value = withSpring(nearest * step, motion.spring.snappy);
      scheduleOnRN(commitIndex, nearest, false);
    })
    .onFinalize(() => {
      if (dragging.value !== 0) {
        dragging.value = 0;
        const nearest =
          step > 0
            ? Math.min(count - 1, Math.max(0, Math.round(thumbX.value / step)))
            : 0;
        thumbX.value = withSpring(nearest * step, motion.spring.snappy);
      }
    });

  const thumbStyle = useAnimatedStyle(() => {
    const extraW = (THUMB_DRAG_WIDTH - THUMB_REST_WIDTH) * dragging.value;
    const w = THUMB_REST_WIDTH + extraW;
    return {
      width: w,
      transform: [
        { translateX: TRACK_PADDING + thumbX.value - extraW / 2 },
        { scale: 1 - 0.04 * dragging.value },
      ],
    };
  });

  const fillStyle = useAnimatedStyle(() => ({
    width: Math.max(
      TRACK_HEIGHT,
      Math.min(trackWidth, TRACK_PADDING + thumbX.value + THUMB_REST_WIDTH),
    ),
  }));

  const stepRelative = (delta: number) => {
    const next = Math.min(options.length - 1, Math.max(0, selectedIndex + delta));
    if (next !== selectedIndex) {
      commitIndex(next, true);
    }
  };

  return (
    <View
      testID={testID}
      accessible={false}
      accessibilityLabel={accessibilityLabel}
      style={styles.root}
    >
      <View style={styles.labelsRow}>
        {options.map((option, index) => {
          const active = index === selectedIndex;
          return (
            <Pressable
              key={String(option)}
              accessibilityRole="button"
              accessibilityLabel={formatLabel(option)}
              accessibilityState={{ selected: active }}
              onPress={() => commitIndex(index, true)}
              style={[
                styles.labelBtn,
                active && styles.labelBtnActive,
              ]}
            >
              <Text
                style={[
                  styles.labelText,
                  {
                    color: active ? colors.primary : colors.textSecondary,
                    fontWeight: active ? "700" : "500",
                  },
                ]}
              >
                {formatLabel(option)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <GestureDetector gesture={pan}>
        <View
          accessibilityRole="adjustable"
          accessibilityLabel={accessibilityLabel}
          accessibilityValue={{ text: formatLabel(value) }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === "increment") stepRelative(1);
            if (event.nativeEvent.actionName === "decrement") stepRelative(-1);
          }}
          onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
          style={[
            styles.track,
            { backgroundColor: colors.rail ?? colors.border },
          ]}
        >
          {trackWidth > 0 && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.fill,
                { backgroundColor: withAlpha(colors.primary, 0.18) },
                fillStyle,
              ]}
            />
          )}

          <View pointerEvents="none" style={styles.dotsRow}>
            {options.map((option, index) => (
              <View
                key={String(option)}
                style={[
                  styles.dot,
                  {
                    backgroundColor:
                      index <= selectedIndex
                        ? colors.primary
                        : colors.textSecondary,
                    opacity: index <= selectedIndex ? 0.55 : 0.35,
                  },
                ]}
              />
            ))}
          </View>

          {trackWidth > 0 && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.thumb,
                {
                  backgroundColor: colors.raised ?? colors.card,
                  borderColor: colors.border,
                },
                thumbStyle,
              ]}
            />
          )}
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 6,
  },
  labelsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
  },
  labelBtn: {
    minWidth: THUMB_REST_WIDTH,
    alignItems: "center",
    paddingVertical: 4,
  },
  labelBtnActive: {
    transform: [{ translateY: -2 }],
  },
  labelText: {
    fontSize: 13,
    fontVariant: ["tabular-nums"],
  },
  track: {
    position: "relative",
    height: TRACK_HEIGHT,
    borderRadius: TRACK_HEIGHT / 2,
    justifyContent: "center",
    overflow: "hidden",
  },
  fill: {
    position: "absolute",
    top: 0,
    left: 0,
    bottom: 0,
    borderRadius: TRACK_HEIGHT / 2,
  },
  dotsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: TRACK_PADDING + THUMB_REST_WIDTH / 2 - 2,
  },
  dot: {
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  thumb: {
    position: "absolute",
    top: TRACK_PADDING,
    left: 0,
    height: THUMB_HEIGHT,
    borderRadius: THUMB_HEIGHT / 2,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: "0 2px 6px rgba(0, 0, 0, 0.14)",
  },
});
