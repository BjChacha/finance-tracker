import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { SecondarySheetScreen } from "@/components/navigation/secondary-sheet-screen";
import { showDialog, showToast } from "@/components/dialog";
import {
  DEFAULT_MODEL_MIRRORS,
  ModelDownloadCanceledError,
  VoiceModelDownloadCard,
  deleteInstalledModel,
  downloadVoiceModel,
  formatBytesMb,
  getAutoParseAfterTranscribeSync,
  getInstalledModelInfo,
  isLocalAsrSupported,
  probeAllMirrors,
  setAutoParseAfterTranscribe,
  voiceLabels,
  type InstalledModelInfo,
  type MirrorProbeResult,
  type ModelDownloadState,
} from "@/features/voice-asr";
import { zh } from "@/i18n/zh";
import { useTheme } from "@/theme";

export default function VoiceModelScreen() {
  const { colors } = useTheme();
  const supported = Platform.OS === "android" && isLocalAsrSupported();
  const [installed, setInstalled] = useState<InstalledModelInfo | null>(() =>
    supported ? getInstalledModelInfo() : null,
  );
  const [downloadState, setDownloadState] = useState<ModelDownloadState>(() =>
    installed
      ? {
          phase: "ready",
          dirUri: installed.dirUri,
          diskUsageBytes: installed.diskUsageBytes,
        }
      : { phase: "not_installed" },
  );
  const [autoParse, setAutoParse] = useState<boolean>(() =>
    getAutoParseAfterTranscribeSync(),
  );
  const [probingMirrors, setProbingMirrors] = useState(false);
  const [mirrorResults, setMirrorResults] = useState<MirrorProbeResult[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
    },
    [],
  );

  const refreshInstalled = useCallback(() => {
    if (!supported) {
      setInstalled(null);
      return;
    }
    const info = getInstalledModelInfo();
    setInstalled(info);
    setDownloadState(
      info
        ? {
            phase: "ready",
            dirUri: info.dirUri,
            diskUsageBytes: info.diskUsageBytes,
          }
        : { phase: "not_installed" },
    );
  }, [supported]);

  const runMirrorProbe = useCallback(async () => {
    setProbingMirrors(true);
    try {
      const results = await probeAllMirrors(DEFAULT_MODEL_MIRRORS);
      setMirrorResults(results);
    } finally {
      setProbingMirrors(false);
    }
  }, []);

  useEffect(() => {
    void runMirrorProbe();
  }, [runMirrorProbe]);

  const handleDownload = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const info = await downloadVoiceModel({
        signal: controller.signal,
        onStateChange: (next) => setDownloadState(next),
      });
      if (abortRef.current === controller) abortRef.current = null;
      setInstalled(info);
      showToast(voiceLabels.downloadDone);
    } catch (error) {
      if (abortRef.current === controller) abortRef.current = null;
      if (
        error instanceof ModelDownloadCanceledError ||
        controller.signal.aborted
      ) {
        setDownloadState({ phase: "canceled" });
      }
    }
  }, []);

  const handleCancelDownload = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleDelete = useCallback(() => {
    showDialog(
      voiceLabels.deleteConfirmTitle,
      voiceLabels.deleteConfirmMessage,
      [
        { text: zh.common.cancel, style: "cancel" },
        {
          text: voiceLabels.deleteAction,
          style: "destructive",
          onPress: () => {
            void (async () => {
              await deleteInstalledModel();
              refreshInstalled();
              showToast(voiceLabels.deleteDone);
            })();
          },
        },
      ],
    );
  }, [refreshInstalled]);

  const handleToggleAutoParse = useCallback((value: boolean) => {
    setAutoParse(value);
    void setAutoParseAfterTranscribe(value);
  }, []);

  const isBusy =
    downloadState.phase === "probing" ||
    downloadState.phase === "downloading" ||
    downloadState.phase === "extracting" ||
    downloadState.phase === "verifying";

  return (
    <SecondarySheetScreen title={voiceLabels.modelScreenTitle}>
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.background }}
        contentContainerStyle={styles.content}
      >

      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <View style={styles.infoRow}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>
            {voiceLabels.statusLabel}
          </Text>
          <Text
            style={[
              styles.value,
              { color: supported && installed ? colors.primary : colors.text },
            ]}
          >
            {!supported
              ? voiceLabels.statusUnsupported
              : installed
                ? voiceLabels.statusReady
                : voiceLabels.statusMissing}
          </Text>
        </View>
        <View style={[styles.divider, { backgroundColor: colors.border }]} />
        <View style={styles.infoRow}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>
            {voiceLabels.diskUsageLabel}
          </Text>
          <Text style={[styles.value, styles.tabular, { color: colors.text }]}>
            {installed ? formatBytesMb(installed.diskUsageBytes) : "—"}
          </Text>
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <View style={styles.toggleRow}>
          <View style={styles.toggleText}>
            <Text style={[styles.toggleTitle, { color: colors.text }]}>
              {voiceLabels.autoParseTitle}
            </Text>
            <Text style={[styles.hint, { color: colors.textSecondary }]}>
              {voiceLabels.autoParseHint}
            </Text>
          </View>
          <Switch
            accessibilityLabel={voiceLabels.autoParseTitle}
            value={autoParse}
            onValueChange={handleToggleAutoParse}
            trackColor={{ false: colors.border, true: colors.primary + "55" }}
            thumbColor={autoParse ? colors.primary : colors.card}
            ios_backgroundColor={colors.border}
          />
        </View>
      </View>

      {supported && (!installed || isBusy || downloadState.phase === "error" || downloadState.phase === "canceled") ? (
        <VoiceModelDownloadCard
          state={downloadState}
          onStart={() => void handleDownload()}
          onCancel={handleCancelDownload}
        />
      ) : null}

      {supported && installed && !isBusy ? (
        <View style={styles.actionRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={voiceLabels.redownloadAction}
            onPress={() => void handleDownload()}
            style={({ pressed }) => [
              styles.actionBtn,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Text style={[styles.actionBtnText, { color: colors.text }]}>
              {voiceLabels.redownloadAction}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={voiceLabels.deleteAction}
            onPress={handleDelete}
            style={({ pressed }) => [
              styles.actionBtn,
              {
                backgroundColor: colors.card,
                borderColor: colors.expense,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Text style={[styles.actionBtnText, { color: colors.expense }]}>
              {voiceLabels.deleteAction}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            {voiceLabels.mirrorSectionTitle}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={voiceLabels.mirrorProbeAction}
            disabled={probingMirrors}
            onPress={() => void runMirrorProbe()}
            hitSlop={8}
          >
            <Text
              style={[
                styles.probeAction,
                { color: colors.primary, opacity: probingMirrors ? 0.5 : 1 },
              ]}
            >
              {probingMirrors
                ? voiceLabels.mirrorProbing
                : voiceLabels.mirrorProbeAction}
            </Text>
          </Pressable>
        </View>

        {probingMirrors && mirrorResults.length === 0 ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={[styles.hint, { color: colors.textSecondary }]}>
              {voiceLabels.mirrorProbing}
            </Text>
          </View>
        ) : (
          mirrorResults.map((result, index) => (
            <View key={result.mirror.id}>
              {index > 0 ? (
                <View style={[styles.divider, { backgroundColor: colors.border }]} />
              ) : null}
              <View style={styles.mirrorRow}>
                <View style={styles.mirrorInfo}>
                  <Text style={[styles.mirrorName, { color: colors.text }]}>
                    {result.mirror.displayName}
                  </Text>
                  <Text style={[styles.mirrorRegion, { color: colors.textSecondary }]}>
                    {result.mirror.label}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.mirrorLatency,
                    styles.tabular,
                    {
                      color: result.ok ? colors.primary : colors.textSecondary,
                    },
                  ]}
                >
                  {result.ok && result.latencyMs !== null
                    ? `${Math.round(result.latencyMs)} ms`
                    : voiceLabels.mirrorUnreachable}
                </Text>
              </View>
            </View>
          ))
        )}
      </View>
      </ScrollView>
    </SecondarySheetScreen>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 14, paddingBottom: 40 },
  card: { borderRadius: 14, padding: 14, gap: 8 },
  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 4,
  },
  label: { fontSize: 14 },
  value: { fontSize: 14, fontWeight: "600" },
  tabular: { fontVariant: ["tabular-nums"] },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 2 },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  toggleText: { flex: 1, gap: 3 },
  toggleTitle: { fontSize: 15, fontWeight: "600" },
  hint: { fontSize: 12, lineHeight: 18 },
  actionRow: { flexDirection: "row", gap: 10 },
  actionBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 12,
  },
  actionBtnText: { fontSize: 14, fontWeight: "600" },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  sectionTitle: { fontSize: 13, fontWeight: "600" },
  probeAction: { fontSize: 12, fontWeight: "600" },
  loadingRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 },
  mirrorRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 6,
    gap: 12,
  },
  mirrorInfo: { flex: 1, gap: 2 },
  mirrorName: { fontSize: 14, fontWeight: "500" },
  mirrorRegion: { fontSize: 12 },
  mirrorLatency: { fontSize: 13, fontWeight: "600" },
});
