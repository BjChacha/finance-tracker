import { useCallback, useEffect, useRef, useState } from "react";
import {
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Mic } from "lucide-react-native";
import { Icon } from "@/components/Icon";
import { showDialog, showToast } from "@/components/dialog";
import { GeometricLoader } from "@/components/motion/geometric-loader";
import { SecondarySheetScreen } from "@/components/navigation/secondary-sheet-screen";
import { getRatesSync } from "@/features/currency";
import { listRules, recordCategoryOutcomes, touchRuleMatch } from "@/features/rules";
import { ensureBaseline } from "@/features/suggestions";
import { useCreateTransactions } from "@/features/transactions/hooks";
import { ParseError, type ParseFailure } from "@/features/transactions/natural-language/deepseek";
import copy from "@/features/transactions/natural-language/labels.json";
import { loadNaturalLanguageContext } from "@/features/transactions/natural-language/load-context";
import { parseTransactionText } from "@/features/transactions/natural-language/remote-parser";
import { MAX_INPUT_CHARACTERS } from "@/features/transactions/natural-language/requests";
import {
  buildReviewItems,
  type ReviewItem,
} from "@/features/transactions/natural-language/review-items";
import {
  ReviewScreen,
  type ReviewSavePayload,
  type ReviewScreenHandle,
} from "@/features/transactions/natural-language/review-screen";
import {
  buildNLRecognitionSample,
  recordNLRecognitionSample,
} from "@/features/transactions/natural-language/sample-log";
import {
  VoiceModelDownloadCard,
  VoiceRecordingPanel,
  getAutoParseAfterTranscribeSync,
  useVoiceInput,
  voiceLabels,
} from "@/features/voice-asr";
import { zh } from "@/i18n/zh";
import { newId } from "@/lib/id";
import { useScreenFocused } from "@/lib/use-screen-focused";
import { useTheme } from "@/theme";

const MAX_CHARACTERS = MAX_INPUT_CHARACTERS;

type Phase =
  | { kind: "input" }
  | { kind: "parsing"; text: string }
  | { kind: "clarify"; text: string }
  | { kind: "failure"; text: string; failure: ParseFailure }
  | {
      kind: "review";
      parseId: string;
      text: string;
      items: ReviewItem[];
      categoryNames: ReadonlyMap<string, string>;
      accountNames: ReadonlyMap<string, string>;
    };

export default function NaturalLanguageTransactionScreen() {
  const { source: param } = useLocalSearchParams<{ source?: string | string[] }>();
  const source = param === "launcher" ? "launcher" : "app";
  return <NaturalLanguageEntry source={source} />;
}

function appendTranscript(
  existing: string,
  transcript: string,
  maxChars: number,
): string {
  const clean = transcript.trim();
  if (!clean) return existing;
  const trimmedExisting = existing.trim();
  const combined = !trimmedExisting
    ? clean
    : /[，。？！；、,.;!?\n]$/.test(trimmedExisting)
      ? `${trimmedExisting}${clean}`
      : `${trimmedExisting}，${clean}`;
  return Array.from(combined).slice(0, maxChars).join("");
}

function NaturalLanguageEntry({ source }: { source: "app" | "launcher" }) {
  const router = useRouter();
  const { colors } = useTheme();
  const focused = useScreenFocused();
  const { mutateAsync: createMany, isPending: savingMany } = useCreateTransactions();
  const reviewRef = useRef<ReviewScreenHandle>(null);
  const inputRef = useRef<TextInput>(null);
  const request = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState("");
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [phase, setPhase] = useState<Phase>({ kind: "input" });

  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [],
  );

  const parse = useCallback(async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    Keyboard.dismiss();
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPhase({ kind: "parsing", text: trimmed });
    try {
      // One id per parse: every item derives its idempotency key from it, so a re-parse
      // creates fresh keys while a double submit within one batch stays a no-op.
      const parseId = newId();
      const snapshot = await loadNaturalLanguageContext();
      if (controller.signal.aborted) return;
      const [result, baseline, rules] = await Promise.all([
        parseTransactionText(trimmed, snapshot.context, {
          signal: controller.signal,
        }),
        ensureBaseline(),
        listRules(),
      ]);
      if (controller.signal.aborted) return;
      const items = buildReviewItems({
        items: result.items,
        context: snapshot.context,
        baseline,
        rules,
        parseId,
        now: new Date(),
        rates: getRatesSync().rates,
        activeProjects: snapshot.activeProjects ?? [],
      });
      if (items.length === 0) {
        setPhase({ kind: "clarify", text: trimmed });
        return;
      }
      setPhase({
        kind: "review",
        parseId,
        text: trimmed,
        items,
        categoryNames: new Map(
          snapshot.context.categories.map((row) => [row.id, row.name]),
        ),
        accountNames: new Map(
          snapshot.context.accounts.map((row) => [row.id, row.name]),
        ),
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      setPhase({
        kind: "failure",
        text: trimmed,
        failure: error instanceof ParseError ? error.failure : "invalid_response",
      });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, []);

  const exit = useCallback(() => {
    if (source === "launcher" && Platform.OS === "android") {
      BackHandler.exitApp();
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }, [router, source]);

  const edit = useCallback(() => {
    const text = "text" in phase ? phase.text : draft;
    setPhase({ kind: "input" });
    setDraft(text);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [draft, phase]);

  const manual = useCallback(() => {
    router.replace("/add-transaction");
  }, [router]);

  const handleTranscribed = useCallback(
    (transcript: string) => {
      const nextDraft = appendTranscript(draftRef.current, transcript, MAX_CHARACTERS);
      setDraft(nextDraft);
      if (getAutoParseAfterTranscribeSync() && nextDraft.trim()) {
        void parse(nextDraft);
        return;
      }
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    [parse],
  );

  const voice = useVoiceInput({ onTranscribed: handleTranscribed });

  const focusComposer = useCallback(() => {
    if (phase.kind === "input") {
      inputRef.current?.focus();
      voice.scheduleWarmup();
    }
  }, [phase.kind, voice.scheduleWarmup]);

  const handleSave = useCallback(
    async (payload: ReviewSavePayload) => {
      try {
        await createMany(payload.inputs);
      } catch (error) {
        // 保留清单与草稿供重试；不向 ReviewScreen 抛出，让它的保存中状态复位
        showDialog(
          zh.common.error,
          error instanceof Error ? error.message : zh.common.error,
        );
        return;
      }
      // 本地样本埋点：记录原文、识别初稿与用户最终修改/删除结果。失败不得阻塞保存/退出
      if (phase.kind === "review") {
        try {
          const sample = buildNLRecognitionSample({
            text: phase.text,
            parseId: phase.parseId,
            initialItems: phase.items,
            inputs: payload.inputs,
            outcomes: payload.outcomes,
            keys: payload.keys,
          });
          await recordNLRecognitionSample(sample);
        } catch (error) {
          console.warn("[nl-sample] failed to record recognition sample", error);
        }
      }
      // 批量聚合单次读-改-写：并发逐笔读改写会让 N 笔只计入 1 笔；失败不影响保存结果
      void recordCategoryOutcomes(
        payload.outcomes.map((outcome) => ({
          suggestionOffered: outcome.suggestionOffered,
          suggestionAccepted: outcome.suggestionAccepted,
          nlOffered: outcome.nlOffered,
          nlAccepted: outcome.nlAccepted,
        })),
      ).catch(() => {});
      for (const outcome of payload.outcomes) {
        if (outcome.ruleId) void touchRuleMatch(outcome.ruleId).catch(() => {});
      }
      showToast(
        `${copy.savedToastPrefix} ${payload.inputs.length} ${copy.savedToastSuffix}`,
      );
      exit();
    },
    [createMany, exit, phase],
  );

  if (phase.kind === "review") {
    return (
      <SecondarySheetScreen
        title={copy.title}
        onBeforeDismiss={() => !reviewRef.current?.closeTopLayer()}
        onDismiss={exit}
        initialScrimOpacity={source === "launcher" ? 0.38 : 0}
      >
        <ReviewScreen
          ref={reviewRef}
          text={phase.text}
          initialItems={phase.items}
          categoryNames={phase.categoryNames}
          accountNames={phase.accountNames}
          rates={getRatesSync().rates}
          submitting={savingMany}
          onModifyText={edit}
          onManual={manual}
          onSave={handleSave}
        />
      </SecondarySheetScreen>
    );
  }

  return (
    <SecondarySheetScreen
      title={copy.title}
      onDismiss={exit}
      onEntered={focusComposer}
      initialScrimOpacity={source === "launcher" ? 0.38 : 0}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {phase.kind === "input" ? (
            <>
              <View
                style={[
                  styles.composer,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}
              >
                {voice.state === "recording" || voice.state === "transcribing" ? (
                  <VoiceRecordingPanel
                    mode={voice.state}
                    durationMs={voice.durationMs}
                    maxDurationMs={voice.maxDurationMs}
                    level={voice.level}
                    warningMessage={voice.error?.message ?? null}
                    onCancel={() => void voice.cancelRecording()}
                    onDone={() => void voice.stopRecording()}
                  />
                ) : (
                  <>
                    <TextInput
                      ref={inputRef}
                      value={draft}
                      onChangeText={setDraft}
                      multiline
                      maxLength={MAX_CHARACTERS}
                      placeholder={copy.placeholder}
                      placeholderTextColor={colors.textSecondary}
                      accessibilityLabel={copy.title}
                      textAlignVertical="top"
                      style={[styles.input, { color: colors.text }]}
                    />
                    <View style={styles.composerFooter}>
                      <View style={styles.footerLeft}>
                        <Text style={[styles.counter, { color: colors.textSecondary }]}>
                          {Array.from(draft).length}/{MAX_CHARACTERS}
                        </Text>
                        <MicButton onPress={voice.onMicPress} />
                      </View>
                      <SubmitButton
                        disabled={!draft.trim()}
                        onPress={() => void parse(draft)}
                      />
                    </View>
                  </>
                )}
              </View>
              {voice.state === "model_missing" ? (
                <VoiceModelDownloadCard
                  state={voice.downloadState}
                  onStart={() => void voice.startModelDownload()}
                  onCancel={voice.cancelModelDownload}
                  onClose={voice.dismissOverlay}
                />
              ) : null}
              {(voice.state === "error" || voice.state === "permission_denied") &&
              voice.error ? (
                <View
                  style={[
                    styles.voiceNotice,
                    { backgroundColor: colors.card, borderColor: colors.border },
                  ]}
                >
                  <Text style={[styles.voiceNoticeText, { color: colors.warning }]}>
                    {voice.error.message}
                  </Text>
                  <View style={styles.voiceNoticeActions}>
                    {voice.error.canOpenSettings ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={voiceLabels.openSettings}
                        onPress={voice.openAppSettings}
                        hitSlop={6}
                      >
                        <Text
                          style={[styles.voiceNoticeLink, { color: colors.primary }]}
                        >
                          {voiceLabels.openSettings}
                        </Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={voiceLabels.close}
                      onPress={voice.dismissOverlay}
                      hitSlop={6}
                    >
                      <Text
                        style={[
                          styles.voiceNoticeLink,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {voiceLabels.close}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}
              <Text style={[styles.hint, { color: colors.textSecondary }]}>
                {copy.hint}
              </Text>
              <View style={styles.examples}>
                <Text style={[styles.examplesLabel, { color: colors.textSecondary }]}>
                  {copy.examplesLabel}
                </Text>
                <View style={styles.chips}>
                  {copy.examples.map((example) => (
                    <Pressable
                      key={example}
                      accessibilityRole="button"
                      onPress={() => {
                        setDraft(example);
                        inputRef.current?.focus();
                      }}
                      style={({ pressed }) => [
                        styles.chip,
                        {
                          backgroundColor: colors.card,
                          borderColor: colors.border,
                          opacity: pressed ? 0.6 : 1,
                        },
                      ]}
                    >
                      <Text style={[styles.chipLabel, { color: colors.text }]}>
                        {example}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            </>
          ) : (
            <>
              <View
                style={[
                  styles.quote,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}
              >
                <Text style={[styles.quoteLabel, { color: colors.textSecondary }]}>
                  {copy.quote}
                </Text>
                <Text selectable style={[styles.quoteText, { color: colors.text }]}>
                  {phase.text}
                </Text>
              </View>
              {phase.kind === "parsing" ? <ParsingCard paused={!focused} /> : null}
              {phase.kind === "clarify" ? (
                <MessageCard
                  icon="circle-question-mark"
                  tone="warning"
                  title={copy.clarifyTitle}
                  message={copy.clarify}
                />
              ) : null}
              {phase.kind === "failure" ? (
                <MessageCard
                  icon="circle-question-mark"
                  tone="expense"
                  title={copy.failureTitle}
                  message={copy.failures[phase.failure] ?? copy.failures.invalid_response}
                />
              ) : null}
              {phase.kind !== "parsing" ? (
                <View style={styles.actions}>
                  {phase.kind === "failure" ? (
                    <SecondaryAction
                      icon="rotate-ccw"
                      label={copy.retry}
                      onPress={() => void parse(phase.text)}
                    />
                  ) : null}
                  <SecondaryAction
                    icon="file-text"
                    label={copy.editText}
                    onPress={edit}
                  />
                  <SecondaryAction
                    icon="plus"
                    label={copy.manual}
                    onPress={manual}
                  />
                </View>
              ) : null}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SecondarySheetScreen>
  );
}

function MicButton({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={voiceLabels.micButtonLabel}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [
        styles.micButton,
        {
          backgroundColor: colors.background,
          borderColor: colors.border,
          opacity: pressed ? 0.65 : 1,
        },
      ]}
    >
      <Mic size={18} color={colors.primary} />
    </Pressable>
  );
}

function SubmitButton({
  disabled,
  onPress,
}: {
  disabled: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copy.submit}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.submit,
        {
          backgroundColor: colors.primary,
          opacity: disabled ? 0.4 : pressed ? 0.85 : 1,
        },
      ]}
    >
      <Icon name="sparkles" size={18} color={colors.onPrimary} />
      <Text style={[styles.submitLabel, { color: colors.onPrimary }]}>
        {copy.submit}
      </Text>
    </Pressable>
  );
}

function ParsingCard({ paused }: { paused: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: colors.card }]}>
      <View style={styles.cardRow}>
        <GeometricLoader variant="signal-return" size={38} paused={paused} />
        <View style={styles.cardText}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            {copy.parsing}
          </Text>
          <Text style={[styles.cardBody, { color: colors.textSecondary }]}>
            {copy.parsingHint}
          </Text>
        </View>
      </View>
    </View>
  );
}

function MessageCard({
  icon,
  tone,
  title,
  message,
}: {
  icon: "circle-question-mark";
  tone: "warning" | "expense";
  title: string;
  message: string;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: colors.card }]}>
      <View style={styles.cardRow}>
        <Icon name={icon} size={18} color={colors[tone]} />
        <View style={styles.cardText}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>{title}</Text>
          <Text style={[styles.cardBody, { color: colors.textSecondary }]}>
            {message}
          </Text>
        </View>
      </View>
    </View>
  );
}

function SecondaryAction({
  icon,
  label,
  onPress,
}: {
  icon: "rotate-ccw" | "file-text" | "plus";
  label: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.secondaryAction,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
          opacity: pressed ? 0.6 : 1,
        },
      ]}
    >
      <Icon name={icon} size={16} color={colors.textSecondary} />
      <Text style={[styles.secondaryLabel, { color: colors.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  composer: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 10 },
  input: { minHeight: 84, fontSize: 16, lineHeight: 24, padding: 0 },
  composerFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  footerLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  micButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  voiceNotice: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 6,
  },
  voiceNoticeText: { fontSize: 13, lineHeight: 19 },
  voiceNoticeActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 16,
  },
  voiceNoticeLink: { fontSize: 13, fontWeight: "600" },
  counter: { fontSize: 12 },
  submit: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 14,
  },
  submitLabel: { fontSize: 15, fontWeight: "700" },
  hint: { fontSize: 13, lineHeight: 20, paddingHorizontal: 2 },
  examples: { gap: 8, paddingTop: 4 },
  examplesLabel: { fontSize: 12 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  chipLabel: { fontSize: 13 },
  quote: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 4 },
  quoteLabel: { fontSize: 12 },
  quoteText: { fontSize: 15, lineHeight: 22 },
  card: { borderRadius: 16, padding: 14 },
  cardRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  cardText: { flex: 1, gap: 2 },
  cardTitle: { fontSize: 15, fontWeight: "600" },
  cardBody: { fontSize: 13, lineHeight: 20 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 2 },
  secondaryAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  secondaryLabel: { fontSize: 13, fontWeight: "600" },
});
