import { useEffect, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Icon } from '@/components/Icon';
import { SecondarySheetScreen } from '@/components/navigation/secondary-sheet-screen';
import { showDialog, showToast } from '@/components/dialog';
import { useAccountBalances } from '@/features/accounts';
import {
  captureDirectionLabel,
  captureLabels as copy,
  captureStatusLabel,
  formatSourceBadges,
  useCaptureHistory,
  useConfirmCaptureItem,
  useDismissAllPendingCaptures,
  useDismissCaptureItem,
  useDrainCaptureEvents,
  usePendingCaptureInbox,
} from '@/features/payment-capture';
import type { CaptureInboxRow } from '@/db/schema';
import { dayjs } from '@/lib/date';
import { formatCentsWithSymbol } from '@/lib/money';
import { useTheme, withAlpha } from '@/theme';

export default function AutoCaptureInboxScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const pendingQuery = usePendingCaptureInbox();
  const historyQuery = useCaptureHistory(30);
  const accountsQuery = useAccountBalances();
  const drain = useDrainCaptureEvents();
  const confirmItem = useConfirmCaptureItem();
  const dismissItem = useDismissCaptureItem();
  const dismissAll = useDismissAllPendingCaptures();

  useEffect(() => {
    drain.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pending = pendingQuery.data ?? [];
  const history = historyQuery.data ?? [];
  const accountNames = useMemo(
    () => new Map((accountsQuery.data ?? []).map((a) => [a.id, a.name])),
    [accountsQuery.data],
  );
  const readyToBatchConfirm = useMemo(
    () =>
      pending.filter(
        (item) =>
          Boolean(item.matchedAccountId) &&
          Boolean(item.matchedCategoryId) &&
          item.direction !== 'refund',
      ),
    [pending],
  );

  const openReview = (item: CaptureInboxRow) => {
    router.push({ pathname: '/auto-capture/review', params: { id: item.id } });
  };

  const handleConfirmOne = (item: CaptureInboxRow) => {
    if (!item.matchedAccountId || !item.matchedCategoryId) {
      openReview(item);
      return;
    }
    confirmItem.mutate(
      { row: item },
      {
        onSuccess: () => showToast(copy.reviewSaved),
        onError: (err) =>
          showDialog('入账失败', err instanceof Error ? err.message : String(err)),
      },
    );
  };

  const handleBatchConfirm = () => {
    if (readyToBatchConfirm.length === 0) return;
    showDialog(
      copy.inboxBatchConfirm,
      `将确认 ${readyToBatchConfirm.length} 笔已匹配账户与分类的记录`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '确认',
          onPress: () => {
            void (async () => {
              let ok = 0;
              for (const item of readyToBatchConfirm) {
                try {
                  await confirmItem.mutateAsync({ row: item });
                  ok += 1;
                } catch {
                  // Leave unmatched/failed item in inbox for manual review.
                }
              }
              showToast(`已入账 ${ok} 笔`);
            })();
          },
        },
      ],
    );
  };

  const handleBatchIgnore = () => {
    if (pending.length === 0) return;
    showDialog(
      copy.inboxBatchIgnore,
      `确定忽略全部 ${pending.length} 笔待确认通知？`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '全部忽略',
          style: 'destructive',
          onPress: () => {
            dismissAll.mutate(undefined, {
              onSuccess: (count) => showToast(`已忽略 ${count} 笔`),
            });
          },
        },
      ],
    );
  };

  const amountColor = (direction: CaptureInboxRow['direction']) => {
    if (direction === 'income' || direction === 'refund') return colors.income;
    if (direction === 'transfer') return colors.text;
    return colors.expense;
  };

  return (
    <SecondarySheetScreen title={copy.inboxTitle} variant="large">
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }}
      >
        {pending.length > 0 && (
          <View style={styles.batchRow}>
            <Pressable
              accessibilityRole="button"
              disabled={readyToBatchConfirm.length === 0 || confirmItem.isPending}
              onPress={handleBatchConfirm}
              style={[
                styles.batchBtn,
                {
                  backgroundColor: colors.primary,
                  opacity: readyToBatchConfirm.length === 0 ? 0.45 : 1,
                },
              ]}
            >
              <Text style={[styles.batchBtnText, { color: colors.onPrimary }]}>
                {copy.inboxBatchConfirm} ({readyToBatchConfirm.length})
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={dismissAll.isPending}
              onPress={handleBatchIgnore}
              style={[styles.batchBtnSecondary, { borderColor: colors.border, backgroundColor: colors.card }]}
            >
              <Text style={[styles.batchBtnSecondaryText, { color: colors.textSecondary }]}>
                {copy.inboxBatchIgnore}
              </Text>
            </Pressable>
          </View>
        )}

        {pending.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: colors.card }]}>
            <Icon name="circle-check-big" size={28} color={colors.textSecondary} />
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
              {copy.inboxEmpty}
            </Text>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {pending.map((item) => {
              const sourceLabel = formatSourceBadges(item);
              const accountName = item.matchedAccountId
                ? accountNames.get(item.matchedAccountId) ?? null
                : null;
              const canOneTap = Boolean(item.matchedAccountId && item.matchedCategoryId);
              return (
                <View key={item.id} style={[styles.itemCard, { backgroundColor: colors.card }]}>
                  <View style={styles.itemHeader}>
                    <View style={styles.badgeRow}>
                      <View
                        style={[
                          styles.sourceBadge,
                          { backgroundColor: withAlpha(colors.primary, 0.14) },
                        ]}
                      >
                        <Text style={[styles.sourceBadgeText, { color: colors.primary }]}>
                          {sourceLabel}
                        </Text>
                      </View>
                      <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                        {captureDirectionLabel(item.direction)} · {dayjs(item.occurredAt).format('MM-DD HH:mm')}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.amountText,
                        { color: amountColor(item.direction) },
                      ]}
                    >
                      {item.direction === 'income' || item.direction === 'refund' ? '+' : ''}
                      {formatCentsWithSymbol(item.amountCents, item.currency)}
                    </Text>
                  </View>

                  <Text style={[styles.merchantText, { color: colors.text }]} numberOfLines={1}>
                    {item.merchant || item.channelLabel}
                  </Text>

                  <Text style={[styles.detailText, { color: colors.textSecondary }]} numberOfLines={1}>
                    {accountName
                      ? `匹配账户：${accountName}`
                      : item.cardLast4
                        ? `未匹配账户（尾号 ${item.cardLast4}）`
                        : item.walletHint
                          ? `未匹配账户（${item.walletHint}）`
                          : '待选择账户与分类'}
                    {item.aiSuggested === 1 ? ' · 已智能补全' : ''}
                  </Text>

                  <View style={styles.actionRow}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => handleConfirmOne(item)}
                      style={[
                        styles.actionPrimary,
                        { backgroundColor: canOneTap ? colors.primary : withAlpha(colors.primary, 0.16) },
                      ]}
                    >
                      <Text
                        style={{
                          color: canOneTap ? colors.onPrimary : colors.primary,
                          fontSize: 13,
                          fontWeight: '600',
                        }}
                      >
                        {canOneTap ? copy.inboxConfirm : copy.inboxEdit}
                      </Text>
                    </Pressable>
                    {canOneTap && (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => openReview(item)}
                        style={[styles.actionSecondary, { borderColor: colors.border }]}
                      >
                        <Text style={{ color: colors.text, fontSize: 13 }}>{copy.inboxEdit}</Text>
                      </Pressable>
                    )}
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => dismissItem.mutate(item.id)}
                      style={[styles.actionSecondary, { borderColor: colors.border }]}
                    >
                      <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                        {copy.inboxIgnore}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {history.length > 0 && (
          <View style={{ marginTop: 8 }}>
            <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
              {copy.inboxHistoryTitle}
            </Text>
            <View style={[styles.historyCard, { backgroundColor: colors.card }]}>
              {history.map((item, idx) => (
                <View key={item.id}>
                  {idx > 0 && (
                    <View style={[styles.divider, { backgroundColor: colors.border }]} />
                  )}
                  <View style={styles.historyRow}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[styles.historyTitle, { color: colors.text }]} numberOfLines={1}>
                        {item.merchant || item.channelLabel}
                      </Text>
                      <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                        {formatSourceBadges(item)} · {captureStatusLabel(item.status)} · {dayjs(item.occurredAt).format('MM-DD HH:mm')}
                      </Text>
                    </View>
                    <Text style={[styles.historyAmount, { color: colors.textSecondary }]}>
                      {formatCentsWithSymbol(item.amountCents, item.currency)}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}
      </ScrollView>
    </SecondarySheetScreen>
  );
}

const styles = StyleSheet.create({
  batchRow: { flexDirection: 'row', gap: 10 },
  batchBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  batchBtnText: { fontSize: 14, fontWeight: '600' },
  batchBtnSecondary: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  batchBtnSecondaryText: { fontSize: 13, fontWeight: '600' },
  emptyCard: {
    borderRadius: 14,
    paddingVertical: 40,
    paddingHorizontal: 20,
    alignItems: 'center',
    gap: 10,
  },
  emptyText: { fontSize: 14 },
  itemCard: { borderRadius: 14, padding: 14, gap: 8 },
  itemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  sourceBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  sourceBadgeText: { fontSize: 11, fontWeight: '700' },
  metaText: { fontSize: 12, fontVariant: ['tabular-nums'] },
  amountText: { fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  merchantText: { fontSize: 15, fontWeight: '600' },
  detailText: { fontSize: 12 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  actionPrimary: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: 'center',
  },
  actionSecondary: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
  sectionTitle: { fontSize: 12, fontWeight: '600', marginBottom: 8, marginLeft: 4 },
  historyCard: { borderRadius: 14, overflow: 'hidden' },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  historyTitle: { fontSize: 14, fontWeight: '500' },
  historyAmount: { fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 14 },
});
