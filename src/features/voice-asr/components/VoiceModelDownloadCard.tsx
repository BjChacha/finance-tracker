import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "@/theme";
import { TOTAL_MODEL_BYTES } from "../constants";
import { voiceLabels } from "../labels";
import { formatBytesMb, type ModelDownloadState } from "../model-manager";

type Props = {
  state: ModelDownloadState;
  onStart: () => void;
  onCancel: () => void;
  onClose?: () => void;
};

export function VoiceModelDownloadCard({
  state,
  onStart,
  onCancel,
  onClose,
}: Props) {
  const { colors } = useTheme();
  const isBusy =
    state.phase === "probing" ||
    state.phase === "downloading" ||
    state.phase === "extracting" ||
    state.phase === "verifying";

  const progressRatio =
    state.phase === "downloading" && state.totalBytes > 0
      ? Math.min(1, Math.max(0, state.bytesWritten / state.totalBytes))
      : state.phase === "extracting" || state.phase === "verifying"
        ? 1
        : 0;

  const percentText =
    state.phase === "downloading" && state.totalBytes > 0
      ? `${Math.floor(progressRatio * 100)}%`
      : null;

  return (
    <View
      testID="voice-model-download-card"
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.text }]}>
          {voiceLabels.downloadCardTitle}
        </Text>
        {onClose && !isBusy ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={voiceLabels.close}
            hitSlop={8}
            onPress={onClose}
          >
            <Text style={[styles.closeText, { color: colors.textSecondary }]}>
              {voiceLabels.close}
            </Text>
          </Pressable>
        ) : null}
      </View>

      <Text style={[styles.body, { color: colors.textSecondary }]}>
        {voiceLabels.downloadCardBody}
      </Text>

      {state.phase === "downloading" ? (
        <View style={styles.progressSection}>
          <View style={styles.progressMeta}>
            <View
              style={[
                styles.badge,
                { backgroundColor: colors.background, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.badgeText, { color: colors.primary }]}>
                {state.mirror.label}
              </Text>
            </View>
            <Text style={[styles.metaText, { color: colors.textSecondary }]}>
              {formatBytesMb(state.bytesWritten)} /{" "}
              {formatBytesMb(state.totalBytes || TOTAL_MODEL_BYTES)}
              {percentText ? ` · ${percentText}` : ""}
            </Text>
          </View>
          <View style={[styles.track, { backgroundColor: colors.border }]}>
            <View
              style={[
                styles.fill,
                {
                  backgroundColor: colors.primary,
                  width: `${Math.round(progressRatio * 100)}%`,
                },
              ]}
            />
          </View>
        </View>
      ) : null}

      {state.phase === "probing" ? (
        <Text style={[styles.statusHint, { color: colors.textSecondary }]}>
          {voiceLabels.probingMirrors}
        </Text>
      ) : null}

      {state.phase === "extracting" ? (
        <Text style={[styles.statusHint, { color: colors.textSecondary }]}>
          {voiceLabels.extracting}
        </Text>
      ) : null}

      {state.phase === "verifying" ? (
        <Text style={[styles.statusHint, { color: colors.textSecondary }]}>
          {voiceLabels.verifying}
        </Text>
      ) : null}

      {state.phase === "error" ? (
        <Text style={[styles.errorText, { color: colors.expense }]}>
          {state.message}
        </Text>
      ) : null}

      {state.phase === "canceled" ? (
        <Text style={[styles.statusHint, { color: colors.textSecondary }]}>
          {voiceLabels.downloadCanceled}
        </Text>
      ) : null}

      <View style={styles.actions}>
        {isBusy ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={voiceLabels.cancelDownload}
            onPress={onCancel}
            style={({ pressed }) => [
              styles.secondaryBtn,
              {
                borderColor: colors.border,
                backgroundColor: colors.background,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Text style={[styles.secondaryBtnText, { color: colors.text }]}>
              {voiceLabels.cancelDownload}
            </Text>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              state.phase === "error" || state.phase === "canceled"
                ? voiceLabels.retryDownload
                : voiceLabels.downloadAction
            }
            onPress={onStart}
            style={({ pressed }) => [
              styles.primaryBtn,
              { backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
              {state.phase === "error" || state.phase === "canceled"
                ? voiceLabels.retryDownload
                : voiceLabels.downloadAction}
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 10,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  title: { fontSize: 15, fontWeight: "700", flex: 1 },
  closeText: { fontSize: 13, fontWeight: "500" },
  body: { fontSize: 13, lineHeight: 19 },
  progressSection: { gap: 6 },
  progressMeta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  badgeText: { fontSize: 11, fontWeight: "600" },
  metaText: { fontSize: 12, fontVariant: ["tabular-nums"] },
  track: {
    height: 6,
    borderRadius: 999,
    overflow: "hidden",
  },
  fill: {
    height: "100%",
    borderRadius: 999,
  },
  statusHint: { fontSize: 12 },
  errorText: { fontSize: 12, lineHeight: 18 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  primaryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 16,
  },
  primaryBtnText: { fontSize: 13, fontWeight: "700" },
  secondaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  secondaryBtnText: { fontSize: 13, fontWeight: "600" },
});
