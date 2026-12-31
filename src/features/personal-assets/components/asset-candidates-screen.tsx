import { useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { showDialog } from '@/components/dialog';
import { FormActionBar } from '@/components/form/form-action-bar';
import { Icon } from '@/components/Icon';
import { IconBubble } from '@/components/IconBubble';
import {
  SecondarySheetScreen,
  SheetHeaderIconButton,
} from '@/components/navigation/secondary-sheet-screen';
import { zh } from '@/i18n/zh';
import { resolveIconKey } from '@/lib/iconResolvers';
import { formatCentsWithSymbol } from '@/lib/money';
import { useTheme, withAlpha } from '@/theme';
import type { TxListItem } from '@/features/transactions';
import {
  AI_CANDIDATE_COPY,
  CANDIDATE_DEFAULT_RANGE_DAYS,
  CANDIDATE_RANGE_OPTIONS,
  guessAssetCategory,
  resolveAssetCategory,
  transactionToAssetInput,
  useCreateAssetsFromCandidates,
  useEnrichAssetCandidates,
  useIgnoreAssetCandidate,
  useMergedAssetCandidates,
  type AssetCandidate,
} from '..';

/**
 * 疑似资产消费清单：
 * - 第一层：本地启发式基底瞬间展示（零阻塞）；
 * - 第二层：后台增量语义识别（品牌型号/精细叶子分类/数量/过滤非资产消费）；
 * - 勾选后批量生成资产；单条可打开预填编辑器调整或忽略；
 * - 底部可展开「已智能过滤 N 笔非资产消费」以找回误过滤项。
 */
export function AssetCandidatesScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const copy = zh.personalAssets;
  const [rangeDays, setRangeDays] = useState<number>(CANDIDATE_DEFAULT_RANGE_DAYS);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [showFiltered, setShowFiltered] = useState(false);

  const {
    candidates,
    filteredOut,
    isLoading,
    isError,
    context,
    aiCache,
  } = useMergedAssetCandidates(rangeDays);
  const enrichment = useEnrichAssetCandidates(rangeDays, { context, aiCache });
  const createBatch = useCreateAssetsFromCandidates();
  const ignoreCandidate = useIgnoreAssetCandidate();

  const allSelectable = useMemo(
    () => (showFiltered ? [...candidates, ...filteredOut] : candidates),
    [candidates, filteredOut, showFiltered],
  );
  const selected = useMemo(
    () => allSelectable.filter((candidate) => selectedIds.has(candidate.transaction.id)),
    [allSelectable, selectedIds],
  );
  const selectedTotal = useMemo(
    () => selected.reduce((sum, candidate) => sum + candidate.transaction.amountBaseCents, 0),
    [selected],
  );

  function changeRange(days: number) {
    setRangeDays(days);
    setSelectedIds(new Set());
    setShowFiltered(false);
  }

  function toggle(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function openEditor(tx: TxListItem) {
    router.push(`/personal-assets/edit?fromTransactionId=${tx.id}`);
  }

  function promptIgnore(tx: TxListItem) {
    showDialog(
      copy.ignoreCandidate,
      `${tx.dateKey} · ${formatCentsWithSymbol(tx.amount, tx.currency)}`,
      [
        { text: zh.common.cancel, style: 'cancel' },
        {
          text: copy.ignoreCandidate,
          style: 'destructive',
          onPress: () => {
            void ignoreCandidate
              .mutateAsync(tx.id)
              .then(() => {
                setSelectedIds((current) => {
                  const next = new Set(current);
                  next.delete(tx.id);
                  return next;
                });
              })
              .catch((error: unknown) => {
                showDialog(zh.common.error, error instanceof Error ? error.message : String(error));
              });
          },
        },
      ],
    );
  }

  function candidateTitle(candidate: AssetCandidate): string {
    const tx = candidate.transaction;
    return candidate.aiDraft?.cleanName.trim() || tx.note.trim() || tx.categoryName || copy.candidatesTitle;
  }

  function formatCandidateMeta(candidate: AssetCandidate): string {
    const tx = candidate.transaction;
    const reasonParts: string[] = [];
    if (candidate.aiDraft?.reason) {
      reasonParts.push(`${AI_CANDIDATE_COPY.smartReasonPrefix} · ${candidate.aiDraft.reason}`);
    } else {
      reasonParts.push(...candidate.reasons.map((reason) => copy.candidateReason[reason]));
    }
    return `${tx.dateKey} · ${formatCentsWithSymbol(tx.amount, tx.currency)}${
      reasonParts.length > 0 ? ` · ${reasonParts.join(' / ')}` : ''
    }`;
  }

  function openCandidateActions(tx: TxListItem, candidate: AssetCandidate) {
    showDialog(
      candidateTitle(candidate),
      formatCandidateMeta(candidate),
      [
        { text: zh.common.cancel, style: 'cancel' },
        { text: copy.editCandidate, onPress: () => openEditor(tx) },
        { text: copy.ignoreCandidate, style: 'destructive', onPress: () => promptIgnore(tx) },
      ],
    );
  }

  function confirmCreate(dismiss: () => void) {
    if (selected.length === 0 || createBatch.isPending) return;
    showDialog(
      copy.confirmCreateTitle,
      copy.confirmCreateMsg(selected.length, formatCentsWithSymbol(selectedTotal)),
      [
        { text: zh.common.cancel, style: 'cancel' },
        {
          text: zh.common.confirm,
          onPress: () => {
            void createBatch
              .mutateAsync(
                selected.map((candidate) =>
                  transactionToAssetInput(candidate.transaction, candidate.aiDraft),
                ),
              )
              .then((ids) => {
                showDialog(copy.createdTitle(ids.length), undefined, [
                  { text: zh.common.gotIt, onPress: dismiss },
                ]);
              })
              .catch((error: unknown) => {
                showDialog(zh.common.error, error instanceof Error ? error.message : String(error));
              });
          },
        },
      ],
    );
  }

  function renderCandidateRow(candidate: AssetCandidate, muted = false) {
    const tx = candidate.transaction;
    const checked = selectedIds.has(tx.id);
    const title = candidateTitle(candidate);
    const originalNote = tx.note.trim();
    const noteDiffers =
      Boolean(candidate.aiDraft?.cleanName.trim()) &&
      Boolean(originalNote) &&
      candidate.aiDraft!.cleanName.trim() !== originalNote;
    const quantity = Math.max(1, candidate.aiDraft?.quantity ?? 1);
    const subParts = [tx.dateKey, tx.parentCategoryName, tx.categoryName, tx.accountName].filter(
      Boolean,
    );
    if (noteDiffers) {
      subParts.push(`${AI_CANDIDATE_COPY.originalNotePrefix}${originalNote}`);
    }
    const sub = subParts.join(' · ');
    const assetCategory = resolveAssetCategory(
      candidate.aiDraft?.categoryKey ?? guessAssetCategory(tx),
    );
    const bubbleIcon = candidate.aiDraft
      ? assetCategory.icon
      : resolveIconKey(tx.categoryIcon, 'category');
    const bubbleColor = candidate.aiDraft
      ? assetCategory.color
      : (tx.categoryColor ?? colors.primary);
    const smartReason = candidate.aiDraft?.reason.trim() ?? '';

    return (
      <View
        key={tx.id}
        style={[
          styles.row,
          { backgroundColor: colors.card, opacity: muted && !checked ? 0.72 : 1 },
        ]}
      >
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked }}
          accessibilityLabel={title}
          onPress={() => toggle(tx.id)}
          style={styles.rowMain}
        >
          <View
            style={[
              styles.checkbox,
              { borderColor: checked ? colors.primary : colors.border },
              checked && { backgroundColor: colors.primary },
            ]}
          >
            {checked && <Icon name="check" size={14} color={colors.onPrimary} />}
          </View>
          <IconBubble name={bubbleIcon} color={bubbleColor} size={36} />
          <View style={{ flex: 1, gap: 3 }}>
            <View style={styles.titleLine}>
              <Text
                style={{ color: colors.text, fontSize: 15, fontWeight: '500', flexShrink: 1 }}
                numberOfLines={1}
              >
                {title}
              </Text>
              {quantity > 1 && (
                <View style={[styles.qtyBadge, { backgroundColor: colors.selection }]}>
                  <Text style={{ color: colors.primary, fontSize: 11, fontWeight: '600' }}>
                    {AI_CANDIDATE_COPY.quantityBadge(quantity)}
                  </Text>
                </View>
              )}
            </View>
            <Text style={{ color: colors.textSecondary, fontSize: 12 }} numberOfLines={1}>
              {sub}
            </Text>
            <View style={styles.reasons}>
              {smartReason ? (
                <View
                  style={[
                    styles.reasonPill,
                    {
                      backgroundColor: muted
                        ? withAlpha(colors.textSecondary, 0.12)
                        : withAlpha(colors.primary, 0.12),
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: muted ? colors.textSecondary : colors.primary,
                      fontSize: 10,
                      fontWeight: '500',
                    }}
                  >
                    {`${AI_CANDIDATE_COPY.smartReasonPrefix} · ${smartReason}`}
                  </Text>
                </View>
              ) : (
                candidate.reasons.map((reason) => (
                  <View
                    key={reason}
                    style={[
                      styles.reasonPill,
                      { backgroundColor: `${reasonColor(reason, colors)}22` },
                    ]}
                  >
                    <Text style={{ color: reasonColor(reason, colors), fontSize: 10 }}>
                      {copy.candidateReason[reason]}
                    </Text>
                  </View>
                ))
              )}
              <View style={styles.categoryTag}>
                <Icon name={assetCategory.icon} size={10} color={colors.textSecondary} />
                <Text style={{ color: colors.textSecondary, fontSize: 10 }}>
                  {assetCategory.label}
                </Text>
              </View>
            </View>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 2 }}>
            <Text style={{ color: colors.expense, fontSize: 15, fontWeight: '600' }}>
              -{formatCentsWithSymbol(tx.amount, tx.currency)}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 10 }}>
              {tx.currency !== 'CNY' ? formatCentsWithSymbol(tx.amountBaseCents) : ' '}
            </Text>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${title} ${copy.editCandidate}`}
          hitSlop={8}
          onPress={() => openCandidateActions(tx, candidate)}
          style={({ pressed }) => [styles.moreButton, { opacity: pressed ? 0.5 : 1 }]}
        >
          <Icon name="more-horizontal" size={18} color={colors.textSecondary} />
        </Pressable>
      </View>
    );
  }

  return (
    <SecondarySheetScreen
      title={copy.candidatesTitle}
      headerRight={
        enrichment.configured && !enrichment.isEnriching && enrichment.pendingCount > 0 ? (
          <SheetHeaderIconButton
            icon="rotate-ccw"
            label={AI_CANDIDATE_COPY.refreshLabel}
            onPress={enrichment.refresh}
          />
        ) : undefined
      }
    >
      {({ dismiss }) => (
        <View style={{ flex: 1, backgroundColor: colors.background }}>
          <ScrollView
            contentContainerStyle={{ padding: 16, paddingBottom: 120 }}
            keyboardShouldPersistTaps="handled"
          >
            {/* 时间窗 */}
            <View style={styles.chipRow}>
              {CANDIDATE_RANGE_OPTIONS.map((days) => {
                const active = rangeDays === days;
                return (
                  <Pressable
                    key={days}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={copy.candidateRange(days)}
                    onPress={() => changeRange(days)}
                    style={[
                      styles.rangeChip,
                      { borderColor: active ? colors.primary : colors.border },
                      active && { backgroundColor: colors.primary },
                    ]}
                  >
                    <Text style={{ color: active ? colors.onPrimary : colors.text, fontSize: 13 }}>
                      {copy.candidateRange(days)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {enrichment.isEnriching && (
              <View
                testID="ai-enriching-pill"
                style={[
                  styles.enrichPill,
                  { backgroundColor: withAlpha(colors.primary, 0.1), borderColor: withAlpha(colors.primary, 0.24) },
                ]}
              >
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '500' }}>
                  {enrichment.processedCount > 0 && enrichment.totalCount > enrichment.processedCount
                    ? AI_CANDIDATE_COPY.enrichingProgress(
                        enrichment.processedCount,
                        enrichment.totalCount,
                      )
                    : AI_CANDIDATE_COPY.enriching(enrichment.totalCount || enrichment.pendingCount)}
                </Text>
              </View>
            )}

            <Text style={[styles.hint, { color: colors.textSecondary }]}>
              {copy.selectedCount(selected.length)} · {copy.candidateHint(rangeDays)}
            </Text>

            {isLoading && (
              <Text style={{ color: colors.textSecondary, textAlign: 'center', paddingVertical: 24 }}>
                {zh.common.loading}
              </Text>
            )}

            {isError && (
              <Text style={{ color: colors.expense, textAlign: 'center', paddingVertical: 24 }}>
                {zh.common.error}
              </Text>
            )}

            {!isLoading && !isError && candidates.length === 0 && (
              <View style={{ alignItems: 'center', paddingVertical: 32, gap: 8 }}>
                <Icon name="sparkles" size={32} color={colors.textSecondary} />
                <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                  {copy.candidateEmpty}
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 13, textAlign: 'center' }}>
                  {copy.candidateEmptyHint}
                </Text>
              </View>
            )}

            {candidates.map((candidate) => renderCandidateRow(candidate))}

            {filteredOut.length > 0 && (
              <View style={styles.filteredSection}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showFiltered }}
                  accessibilityLabel={AI_CANDIDATE_COPY.filteredToggle(filteredOut.length)}
                  onPress={() => setShowFiltered((open) => !open)}
                  style={({ pressed }) => [
                    styles.filteredToggle,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  <View style={styles.filteredToggleLeft}>
                    <Icon name="sparkles" size={14} color={colors.textSecondary} />
                    <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '500' }}>
                      {AI_CANDIDATE_COPY.filteredToggle(filteredOut.length)}
                    </Text>
                  </View>
                  <Icon
                    name={showFiltered ? 'chevron-up' : 'chevron-down'}
                    size={16}
                    color={colors.textSecondary}
                  />
                </Pressable>

                {showFiltered && (
                  <View style={{ marginTop: 8 }}>
                    <Text style={[styles.filteredHint, { color: colors.textSecondary }]}>
                      {AI_CANDIDATE_COPY.filteredHint}
                    </Text>
                    {filteredOut.map((candidate) => renderCandidateRow(candidate, true))}
                  </View>
                )}
              </View>
            )}
          </ScrollView>

          <FormActionBar
            label={copy.createSelected(selected.length)}
            icon="check"
            disabled={selected.length === 0}
            pending={createBatch.isPending}
            keyboardAware={false}
            hint={
              selected.length > 0
                ? `${copy.candidateTotal(formatCentsWithSymbol(selectedTotal))} · ${copy.selectedCount(selected.length)}`
                : undefined
            }
            onPress={() => confirmCreate(dismiss)}
          />
        </View>
      )}
    </SecondarySheetScreen>
  );
}

function reasonColor(
  reason: AssetCandidate['reasons'][number],
  colors: { primary: string; transfer: string; income: string },
): string {
  if (reason === 'large') return colors.primary;
  if (reason === 'category') return colors.transfer;
  return colors.income;
}

const styles = StyleSheet.create({
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  rangeChip: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  enrichPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginBottom: 10,
  },
  hint: { fontSize: 12, marginBottom: 12 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    marginBottom: 8,
    paddingLeft: 12,
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  qtyBadge: {
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  reasons: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  reasonPill: { borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1 },
  categoryTag: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  moreButton: {
    width: 36,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filteredSection: { marginTop: 12 },
  filteredToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  filteredToggleLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  filteredHint: { fontSize: 11, marginBottom: 8, marginLeft: 4 },
});
