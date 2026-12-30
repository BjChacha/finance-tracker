import { useEffect } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useTheme } from "@/theme";
import { voiceLabels } from "../labels";

const BAR_WEIGHTS = [0.42, 0.72, 0.95, 0.68, 1.0, 0.78, 0.56, 0.88, 0.62, 0.45];

function formatTimer(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function WaveformBar({
  level,
  weight,
  color,
}: {
  level: number;
  weight: number;
  color: string;
}) {
  const height = useSharedValue(6);

  useEffect(() => {
    const target = 6 + Math.round(level * weight * 26);
    height.value = withTiming(target, { duration: 65 });
  }, [height, level, weight]);

  const animatedStyle = useAnimatedStyle(() => ({
    height: height.value,
  }));

  return <Animated.View style={[styles.bar, { backgroundColor: color }, animatedStyle]} />;
}

type Props = {
  mode: "recording" | "transcribing";
  durationMs: number;
  maxDurationMs: number;
  level: number;
  warningMessage?: string | null;
  onCancel: () => void;
  onDone: () => void;
};

export function VoiceRecordingPanel({
  mode,
  durationMs,
  maxDurationMs,
  level,
  warningMessage,
  onCancel,
  onDone,
}: Props) {
  const { colors } = useTheme();

  if (mode === "transcribing") {
    return (
      <View testID="voice-transcribing-panel" style={styles.transcribing}>
        <ActivityIndicator size="small" color={colors.primary} />
        <Text style={[styles.transcribingText, { color: colors.text }]}>
          {voiceLabels.transcribingStatus}
        </Text>
      </View>
    );
  }

  return (
    <View testID="voice-recording-panel" style={styles.panel}>
      <View style={styles.topRow}>
        <View style={styles.statusRow}>
          <View style={[styles.dot, { backgroundColor: colors.expense }]} />
          <Text style={[styles.statusText, { color: colors.text }]}>
            {voiceLabels.recordingStatus}
          </Text>
        </View>
        <Text style={[styles.timer, { color: colors.textSecondary }]}>
          {formatTimer(durationMs)} / {formatTimer(maxDurationMs)}
        </Text>
      </View>

      <View style={styles.waveform}>
        {BAR_WEIGHTS.map((weight, index) => (
          <WaveformBar
            key={index}
            level={level}
            weight={weight}
            color={colors.primary}
          />
        ))}
      </View>

      {warningMessage ? (
        <Text style={[styles.warning, { color: colors.warning }]}>
          {warningMessage}
        </Text>
      ) : null}

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={voiceLabels.recordingCancel}
          onPress={onCancel}
          style={({ pressed }) => [
            styles.cancelBtn,
            {
              backgroundColor: colors.background,
              borderColor: colors.border,
              opacity: pressed ? 0.65 : 1,
            },
          ]}
        >
          <Text style={[styles.cancelLabel, { color: colors.text }]}>
            {voiceLabels.recordingCancel}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={voiceLabels.recordingDone}
          onPress={onDone}
          style={({ pressed }) => [
            styles.doneBtn,
            { backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1 },
          ]}
        >
          <Text style={[styles.doneLabel, { color: colors.onPrimary }]}>
            {voiceLabels.recordingDone}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: 12,
    paddingVertical: 6,
  },
  transcribing: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    minHeight: 84,
  },
  transcribingText: {
    fontSize: 15,
    fontWeight: "600",
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 14,
    fontWeight: "600",
  },
  timer: {
    fontSize: 13,
    fontVariant: ["tabular-nums"],
  },
  waveform: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 36,
  },
  bar: {
    width: 4,
    borderRadius: 2,
  },
  warning: {
    fontSize: 12,
    lineHeight: 18,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 10,
  },
  cancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  cancelLabel: {
    fontSize: 14,
    fontWeight: "600",
  },
  doneBtn: {
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 12,
  },
  doneLabel: {
    fontSize: 14,
    fontWeight: "700",
  },
});
