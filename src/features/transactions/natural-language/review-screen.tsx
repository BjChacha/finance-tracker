import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ForwardedRef,
} from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ColorValue,
  type LayoutChangeEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, type IconName } from "@/components/Icon";
import { IconBubble } from "@/components/IconBubble";
import { showDialog } from "@/components/dialog";
import type { TransactionType } from "@/db/schema";
import { zh } from "@/i18n/zh";
import { evalMoneyExpr } from "@/lib/calc";
import { formatCentsWithSymbol } from "@/lib/money";
import { useTheme } from "@/theme";
import {
  TransactionForm,
  type TransactionFormHandle,
} from "../components/TransactionForm";
import type { TxInput } from "../repository";
import copy from "./labels.json";
import {
  buildReviewSave,
  reviewItemIssues,
  type ReviewItem,
  type ReviewItemIssue,
  type ReviewItemOutcome,
} from "./review-items";

export type ReviewSavePayload = {
  inputs: TxInput[];
  outcomes: ReviewItemOutcome[];
  /** Saved item keys aligned with inputs/outcomes (for sample logging). */
  keys: string[];
};

export type ReviewScreenHandle = {
  /** 关闭最上层：表单内打开的 picker/keypad → 收起展开卡片；返回是否已消费。 */
  closeTopLayer: () => boolean;
};

export type ReviewScreenProps = {
  text: string;
  initialItems: ReviewItem[];
  categoryNames: ReadonlyMap<string, string>;
  accountNames: ReadonlyMap<string, string>;
  rates: Readonly<Record<string, number>>;
  submitting: boolean;
  onModifyText: () => void;
  onManual: () => void;
  onSave: (payload: ReviewSavePayload) => void | Promise<void>;
};

/** 每种阻塞项对应的卡片提示文案。 */
const ISSUE_COPY: Record<ReviewItemIssue, string> = {
  date_confirmation_required: copy.datePending,
  amount_required: copy.missingAmount,
  category_required: copy.missingCategory,
  destination_required: copy.missingDestination,
  account_required: copy.missingAccount,
  same_transfer_account: copy.sameAccount,
  invalid_fee: copy.invalidFee,
  invalid_date: copy.invalidDate,
};

function issueCopy(issue: ReviewItemIssue): string {
  return ISSUE_COPY[issue];
}

/** 类型对应的语义色：支出红 / 收入绿 / 转账蓝。 */
function typeColor(
  type: TransactionType,
  colors: {
    expense: string;
    income: string;
    transfer: string;
  },
): string {
  if (type === "income") return colors.income;
  if (type === "transfer") return colors.transfer;
  return colors.expense;
}

/** 头部类型图标：转账用双向箭头，收入/支出用基础类型图标。 */
function typeIcon(type: TransactionType): IconName {
  if (type === "transfer") return "arrow-left-right";
  if (type === "income") return "trending-up";
  return "shopping-bag";
}

/** 金额摘要：用表达式求值结果展示；无法解析时显示 --。 */
function amountText(item: ReviewItem): string {
  const cents = evalMoneyExpr(item.draft.amountText);
  if (cents === null) return "--";
  const sign =
    item.draft.type === "expense"
      ? "-"
      : item.draft.type === "income"
        ? "+"
        : "";
  return `${sign}${formatCentsWithSymbol(Math.abs(cents), item.draft.currency)}`;
}

function ReviewScreenComponent(
  {
    text,
    initialItems,
    categoryNames,
    accountNames,
    rates,
    submitting,
    onModifyText,
    onManual,
    onSave,
  }: ReviewScreenProps,
  ref: ForwardedRef<ReviewScreenHandle>,
) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [items, setItems] = useState<ReviewItem[]>(initialItems);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  // 本地提交锁：父级 submitting 生效前的同一帧内也阻止双击重复提交
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const formRef = useRef<TransactionFormHandle>(null);
  const listRef = useRef<ScrollView>(null);
  // 卡片在列表内容坐标中的 y；展开时等布局更新后再滚，保证头部/表单可见
  const cardYRef = useRef<Map<string, number>>(new Map());
  const pendingScrollKeyRef = useRef<string | null>(null);
  // 返回键处理经 ref 读取最新展开状态，避免 handle 随状态重挂
  const expandedKeyRef = useRef(expandedKey);
  expandedKeyRef.current = expandedKey;

  const rows = useMemo(
    () => items.map((item) => ({ item, issues: reviewItemIssues(item) })),
    [items],
  );
  const blockingCount = useMemo(
    () => rows.filter((row) => row.issues.length > 0).length,
    [rows],
  );

  // 按币种汇总支出（转账与收入不计入），保留首次出现的币种顺序
  const expenseTotals = useMemo(() => {
    const sums = new Map<string, number>();
    for (const { item } of rows) {
      if (item.draft.type !== "expense") continue;
      const cents = evalMoneyExpr(item.draft.amountText);
      if (cents === null || cents <= 0) continue;
      const currency = item.draft.currency;
      sums.set(currency, (sums.get(currency) ?? 0) + cents);
    }
    return Array.from(sums.entries()).map(([currency, cents]) =>
      formatCentsWithSymbol(cents, currency),
    );
  }, [rows]);

  const updateDraft = useCallback(
    (key: string, draft: ReviewItem["draft"]) => {
      setItems((prev) =>
        prev.map((item) =>
          item.key === key ? { ...item, draft } : item,
        ),
      );
    },
    [],
  );

  const collapse = useCallback(() => {
    pendingScrollKeyRef.current = null;
    setExpandedKey(null);
  }, []);

  const toggle = useCallback((key: string) => {
    if (expandedKeyRef.current === key) {
      pendingScrollKeyRef.current = null;
      setExpandedKey(null);
      return;
    }
    pendingScrollKeyRef.current = key;
    setExpandedKey(key);
  }, []);

  // 展开会同时收起上一张卡并改变布局；等本卡新布局回调到达后再按其最新 y 滚动，
  // 避免用旧坐标把卡片滚出视口。
  const rememberCardY = useCallback(
    (key: string, event: LayoutChangeEvent) => {
      const y = event.nativeEvent.layout.y;
      cardYRef.current.set(key, y);
      if (pendingScrollKeyRef.current === key && expandedKeyRef.current === key) {
        pendingScrollKeyRef.current = null;
        listRef.current?.scrollTo({ y: Math.max(0, y - 8), animated: true });
      }
    },
    [],
  );

  const removeItem = useCallback((key: string) => {
    setItems((prev) => prev.filter((item) => item.key !== key));
    setExpandedKey((prev) => (prev === key ? null : prev));
  }, []);

  const requestRemove = useCallback(
    (key: string) => {
      showDialog(copy.removeTitle, copy.removeMessage, [
        { text: zh.common.cancel, style: "cancel" },
        {
          text: copy.removeConfirm,
          style: "destructive",
          onPress: () => removeItem(key),
        },
      ]);
    },
    [removeItem],
  );

  useImperativeHandle(
    ref,
    () => ({
      closeTopLayer: () => {
        if (formRef.current?.closeOverlaysIfAny()) return true;
        if (expandedKeyRef.current !== null) {
          setExpandedKey(null);
          return true;
        }
        return false;
      },
    }),
    [],
  );

  const saveDisabled =
    submitting || saving || items.length === 0 || blockingCount > 0;
  const saveLabel = `${copy.save} ${items.length} ${copy.saveUnit}`;

  const handleSave = useCallback(async () => {
    // 同步 ref 拦截同一帧内的连续点击（saving state 要等下一帧才生效）
    if (savingRef.current || saveDisabled) return;
    const built = buildReviewSave(items, rates);
    if (!built.ok) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await onSave({
        inputs: built.inputs,
        outcomes: built.outcomes,
        keys: items.map((item) => item.key),
      });
    } catch {
      // 父级 onSave 负责展示失败原因；这里防御性吞掉拒绝，保持清单可重试
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [saveDisabled, items, rates, onSave]);

  const editorHeight = Math.min(640, Math.max(360, windowHeight - 220));
  const totalLine =
    `${copy.totalPrefix}${items.length}${copy.totalUnit}` +
    (expenseTotals.length > 0
      ? ` · ${copy.expenseTotalPrefix}${expenseTotals.join(" · ")}`
      : "");

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <View
          style={[
            styles.quote,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.quoteHeader}>
            <Text style={[styles.quoteLabel, { color: colors.textSecondary }]}>
              {copy.quote}
            </Text>
            <Pressable
              testID="review-edit-text"
              accessibilityRole="button"
              accessibilityLabel={copy.editText}
              hitSlop={8}
              onPress={onModifyText}
            >
              <Text style={[styles.quoteAction, { color: colors.primary }]}>
                {copy.editText}
              </Text>
            </Pressable>
          </View>
          <Text selectable style={[styles.quoteText, { color: colors.text }]}>
            {text}
          </Text>
        </View>
        {items.length > 0 ? (
          <Text style={[styles.reviewHint, { color: colors.textSecondary }]}>
            {copy.reviewHint.replace("{count}", String(items.length))}
          </Text>
        ) : null}
      </View>

      {items.length === 0 ? (
        <View testID="review-empty" style={styles.empty}>
          <Text style={[styles.emptyTitle, { color: colors.text }]}>
            {copy.emptyTitle}
          </Text>
          <Text style={[styles.emptyMessage, { color: colors.textSecondary }]}>
            {copy.emptyMessage}
          </Text>
          <View style={styles.emptyActions}>
            <Pressable
              testID="review-empty-edit"
              accessibilityRole="button"
              accessibilityLabel={copy.editText}
              onPress={onModifyText}
              style={({ pressed }) => [
                styles.emptyButton,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  opacity: pressed ? 0.6 : 1,
                },
              ]}
            >
              <Icon name="file-text" size={16} color={colors.textSecondary} />
              <Text style={[styles.emptyButtonLabel, { color: colors.text }]}>
                {copy.editText}
              </Text>
            </Pressable>
            <Pressable
              testID="review-empty-manual"
              accessibilityRole="button"
              accessibilityLabel={copy.manual}
              onPress={onManual}
              style={({ pressed }) => [
                styles.emptyButton,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  opacity: pressed ? 0.6 : 1,
                },
              ]}
            >
              <Icon name="plus" size={16} color={colors.textSecondary} />
              <Text style={[styles.emptyButtonLabel, { color: colors.text }]}>
                {copy.manual}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <>
          <ScrollView
            ref={listRef}
            testID="review-list"
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            style={styles.list}
            contentContainerStyle={styles.listContent}
          >
            {rows.map(({ item, issues }) => {
              const isExpanded = expandedKey === item.key;
              const { draft, flags } = item;
              const categoryName = draft.categoryId
                ? categoryNames.get(draft.categoryId)
                : undefined;
              const accountName = draft.accountId
                ? accountNames.get(draft.accountId)
                : undefined;
              const toAccountName = draft.toAccountId
                ? accountNames.get(draft.toAccountId)
                : undefined;
              const title =
                draft.note.trim() || categoryName || copy.untitledItem;
              const color = typeColor(draft.type, colors);
              const where =
                draft.type === "transfer"
                  ? `${accountName ?? copy.accountUnset} → ${
                      toAccountName ?? copy.accountUnset
                    }`
                  : `${categoryName ?? copy.categoryUnset} · ${
                      accountName ?? copy.accountUnset
                    }`;
              const when =
                flags.dateNeedsConfirmation && !draft.dateSelected
                  ? copy.datePending
                  : `${draft.dateText} ${draft.timeText}`;

              const tags: string[] = [];
              if (
                item.inferred.account &&
                draft.accountId === item.recognized.accountId
              )
                tags.push(copy.inferredTag);
              if (
                item.inferred.toAccount &&
                draft.toAccountId === item.recognized.toAccountId
              )
                tags.push(copy.inferredTag);
              if (
                item.recommended.categoryId !== null &&
                draft.categoryId === item.recommended.categoryId
              )
                tags.push(copy.recommendedTag);
              if (
                item.recommended.accountId !== null &&
                draft.accountId === item.recommended.accountId
              )
                tags.push(copy.recommendedTag);
              if (
                item.recommended.toAccountId !== null &&
                draft.toAccountId === item.recommended.toAccountId
              )
                tags.push(copy.recommendedTag);
              if (
                item.rule !== null &&
                draft.categoryId === item.rule.categoryId
              )
                tags.push(copy.ruleTag);
              const uniqueTags = Array.from(new Set(tags));
              // 头部作为单一无障碍按钮，需把金额/次行/标签/阻塞提示一起读出
              const headerLabel = [
                title,
                amountText(item),
                where,
                when,
                ...uniqueTags,
                ...(flags.directionNeedsConfirmation
                  ? [copy.directionCheck]
                  : []),
                ...issues.map(issueCopy),
              ].join("，");

              const borderColor: ColorValue =
                issues.length > 0
                  ? colors.warning
                  : isExpanded
                    ? colors.primary
                    : colors.border;

              return (
                <View
                  key={item.key}
                  testID={`review-item-${item.key}`}
                  onLayout={(event) => rememberCardY(item.key, event)}
                  style={[
                    styles.card,
                    {
                      backgroundColor: colors.card,
                      borderColor,
                    },
                  ]}
                >
                  <View style={styles.headerRow}>
                    <Pressable
                      testID={`review-item-header-${item.key}`}
                      accessibilityRole="button"
                      accessibilityLabel={headerLabel}
                      accessibilityState={{ expanded: isExpanded }}
                      onPress={() => toggle(item.key)}
                      style={styles.headerPressable}
                    >
                    <View testID={`review-item-icon-${item.key}`}>
                      <IconBubble
                        name={typeIcon(draft.type)}
                        color={color}
                        size={36}
                      />
                    </View>
                    <View style={styles.headerBody}>
                      <View style={styles.titleRow}>
                        <Text
                          numberOfLines={1}
                          style={[styles.title, { color: colors.text }]}
                        >
                          {title}
                        </Text>
                        <Text style={[styles.amount, { color }]}>
                          {amountText(item)}
                        </Text>
                      </View>
                      <Text
                        numberOfLines={1}
                        style={[styles.sub, { color: colors.textSecondary }]}
                      >
                        {`${where} · ${when}`}
                      </Text>
                      {uniqueTags.length > 0 ||
                      flags.directionNeedsConfirmation ? (
                        <View style={styles.tagsRow}>
                          {uniqueTags.map((tag) => (
                            <Text
                              key={tag}
                              style={[
                                styles.tag,
                                {
                                  color: colors.primary,
                                  borderColor: colors.primary,
                                },
                              ]}
                            >
                              {tag}
                            </Text>
                          ))}
                          {flags.directionNeedsConfirmation ? (
                            <Text
                              style={[
                                styles.tag,
                                {
                                  color: colors.warning,
                                  borderColor: colors.warning,
                                },
                              ]}
                            >
                              {copy.directionCheck}
                            </Text>
                          ) : null}
                        </View>
                      ) : null}
                      {issues.length > 0 ? (
                        <View style={styles.issueRow}>
                          <Text style={{ color: colors.warning }}>⚠</Text>
                          {issues.map((issue) => (
                            <Text
                              key={issue}
                              style={[styles.issue, { color: colors.warning }]}
                            >
                              {issueCopy(issue)}
                            </Text>
                          ))}
                        </View>
                      ) : null}
                    </View>
                    <View
                      testID={`review-item-chevron-${item.key}`}
                      style={styles.chevron}
                    >
                      <Icon
                        name={isExpanded ? "chevron-down" : "chevron-up"}
                        size={18}
                        color={colors.textSecondary}
                      />
                    </View>
                    </Pressable>
                    <Pressable
                      testID={`review-item-remove-${item.key}`}
                      accessibilityRole="button"
                      accessibilityLabel={copy.remove}
                      hitSlop={8}
                      onPress={() => requestRemove(item.key)}
                      style={({ pressed }) => [
                        styles.removeButton,
                        { opacity: pressed ? 0.6 : 1 },
                      ]}
                    >
                      <Icon
                        name="trash-2"
                        size={16}
                        color={colors.textSecondary}
                      />
                    </Pressable>
                  </View>
                  {isExpanded ? (
                    <View
                      testID={`review-item-editor-${item.key}`}
                      style={[
                        styles.editor,
                        {
                          height: editorHeight,
                          borderTopColor: colors.border,
                        },
                      ]}
                    >
                      <TransactionForm
                        ref={formRef}
                        mode="create"
                        prefillPolicy="explicit"
                        initialDraft={draft}
                        sessionKey={`review:${item.key}`}
                        clientTag={item.clientTag}
                        onDraftChange={(next) => updateDraft(item.key, next)}
                        actionLabel={copy.finishEditing}
                        actionHint={copy.draftOnlyHint}
                        onAction={collapse}
                        dateSelectionRequiredMessage={
                          flags.dateNeedsConfirmation
                            ? copy.datePendingHint
                            : undefined
                        }
                        onSubmit={async () => {}}
                      />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </ScrollView>

          <View
            style={[
              styles.footer,
              {
                backgroundColor: colors.card,
                borderTopColor: colors.border,
                paddingBottom: Math.max(insets.bottom, 12),
              },
            ]}
          >
            <Text style={[styles.totalLine, { color: colors.text }]}>
              {totalLine}
            </Text>
            {blockingCount > 0 ? (
              <Text style={[styles.remaining, { color: colors.warning }]}>
                {`${copy.remainingPrefix}${blockingCount}${copy.remainingSuffix}`}
              </Text>
            ) : null}
            <Pressable
              testID="review-save"
              accessibilityRole="button"
              accessibilityLabel={saveLabel}
              accessibilityState={{ disabled: saveDisabled }}
              disabled={saveDisabled}
              onPress={() => void handleSave()}
              style={({ pressed }) => [
                styles.saveButton,
                {
                  backgroundColor: colors.primary,
                  opacity: saveDisabled ? 0.4 : pressed ? 0.85 : 1,
                },
              ]}
            >
              <Text style={[styles.saveLabel, { color: colors.onPrimary }]}>
                {saveLabel}
              </Text>
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}

export const ReviewScreen = forwardRef<
  ReviewScreenHandle,
  ReviewScreenProps
>(ReviewScreenComponent);

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { paddingHorizontal: 16, paddingTop: 12, gap: 8 },
  quote: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 4,
  },
  quoteHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  quoteLabel: { fontSize: 12 },
  quoteAction: { fontSize: 12, fontWeight: "700" },
  quoteText: { fontSize: 15, lineHeight: 22 },
  reviewHint: { fontSize: 12, lineHeight: 18, paddingHorizontal: 2 },
  list: { flex: 1 },
  listContent: { padding: 16, gap: 12, paddingBottom: 24 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 4,
    padding: 14,
  },
  headerPressable: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  headerBody: { flex: 1, gap: 3 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { flex: 1, fontSize: 15, fontWeight: "600" },
  amount: { fontSize: 15, fontWeight: "700", fontVariant: ["tabular-nums"] },
  sub: { fontSize: 12, lineHeight: 18 },
  tagsRow: { flexDirection: "row", flexWrap: "wrap", gap: 4, paddingTop: 2 },
  tag: {
    fontSize: 10,
    lineHeight: 14,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  issueRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingTop: 2 },
  issue: { fontSize: 12, lineHeight: 18, fontWeight: "600" },
  chevron: { paddingTop: 2, alignItems: "center", justifyContent: "center" },
  removeButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  editor: { borderTopWidth: StyleSheet.hairlineWidth },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 8,
  },
  emptyTitle: { fontSize: 16, fontWeight: "600" },
  emptyMessage: { fontSize: 13, lineHeight: 20, textAlign: "center" },
  emptyActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 8,
    paddingTop: 4,
  },
  emptyButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  emptyButtonLabel: { fontSize: 13, fontWeight: "600" },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  totalLine: { fontSize: 13, fontWeight: "600" },
  remaining: { fontSize: 12, lineHeight: 18, fontWeight: "600" },
  saveButton: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    borderRadius: 16,
  },
  saveLabel: { fontSize: 15, fontWeight: "700" },
});
