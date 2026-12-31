import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { showDialog } from '@/components/dialog';
import { Icon } from '@/components/Icon';
import { IconBubble } from '@/components/IconBubble';
import { zh } from '@/i18n/zh';
import { resolveIconKey } from '@/lib/iconResolvers';
import { useTheme } from '@/theme';
import { withAlpha } from '@/theme/color';
import {
  useAdoptAddCategorySuggestion,
  useAdoptRemoveCategorySuggestion,
  useCategorySuggestions,
  useDismissCategorySuggestion,
  useRefreshCategorySuggestions,
} from '../suggestion-hooks';
import type {
  CategoryAddSuggestion,
  CategoryRemoveSuggestion,
} from '../suggestion-types';

const TYPE_LABELS = {
  expense: zh.tx.expense,
  income: zh.tx.income,
  transfer: zh.tx.transfer,
} as const;

export function CategorySuggestionsCard() {
  const { colors } = useTheme();
  const { data: store } = useCategorySuggestions();
  const refresh = useRefreshCategorySuggestions();
  const adoptAdd = useAdoptAddCategorySuggestion();
  const adoptRemove = useAdoptRemoveCategorySuggestion();
  const dismiss = useDismissCategorySuggestion();

  const additions = store?.additions ?? [];
  const removals = store?.removals ?? [];
  const hasSuggestions = additions.length > 0 || removals.length > 0;
  const busy = refresh.isPending;

  function onRefresh() {
    if (busy) return;
    void refresh.mutateAsync().then((result) => {
      if (result.notice) {
        showDialog('分类智能建议', result.notice);
      }
    }).catch(() => {
      showDialog('分类智能建议', '分析失败，请稍后重试。');
    });
  }

  function onAdoptAdd(suggestion: CategoryAddSuggestion) {
    void adoptAdd.mutateAsync(suggestion).catch((error: unknown) => {
      showDialog('新增失败', error instanceof Error ? error.message : String(error));
    });
  }

  function onAdoptRemove(suggestion: CategoryRemoveSuggestion) {
    const mergeHint = suggestion.mergeTargetName
      ? `\n后续同类记账可改记至「${suggestion.mergeTargetName}」。`
      : '';
    showDialog(
      `归档移除「${suggestion.categoryName}」`,
      `归档后历史账目完整保留，仅从新增分类列表中隐藏。${mergeHint}`,
      [
        { text: zh.common.cancel, style: 'cancel' },
        {
          text: '归档移除',
          style: 'destructive',
          onPress: () => {
            void adoptRemove.mutateAsync(suggestion).catch((error: unknown) => {
              showDialog('归档失败', error instanceof Error ? error.message : String(error));
            });
          },
        },
      ],
    );
  }

  function onDismiss(key: string) {
    void dismiss.mutateAsync(key).catch(() => {
      /* ignore dismissal errors */
    });
  }

  if (!hasSuggestions) {
    return (
      <View
        style={[
          styles.compactCard,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <View style={styles.compactLeft}>
          <Icon name="sparkles" size={18} color={colors.primary} />
          <Text
            style={{ color: colors.text, fontSize: 14, fontWeight: '500', flex: 1 }}
            numberOfLines={1}
          >
            {busy ? '正在分析近期备注…' : '根据近期备注智能体检分类'}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={busy ? '正在分析近期备注' : '立即分析分类'}
          disabled={busy}
          onPress={onRefresh}
          style={({ pressed }) => [
            styles.compactButton,
            {
              backgroundColor: withAlpha(colors.primary, 0.16),
              opacity: busy ? 0.65 : pressed ? 0.72 : 1,
            },
          ]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Text style={{ color: colors.primary, fontSize: 13, fontWeight: '600' }}>
              立即分析
            </Text>
          )}
        </Pressable>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <View style={styles.header}>
        <View style={styles.headerTitleWrap}>
          <Icon name="sparkles" size={18} color={colors.primary} />
          <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
            分类智能建议
          </Text>
          <View
            style={[
              styles.countBadge,
              { backgroundColor: withAlpha(colors.primary, 0.14) },
            ]}
          >
            <Text style={{ color: colors.primary, fontSize: 11, fontWeight: '600' }}>
              {additions.length + removals.length}
            </Text>
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={busy ? '正在分析近期备注' : '重新分析分类建议'}
          disabled={busy}
          onPress={onRefresh}
          style={({ pressed }) => [
            styles.refreshBtn,
            { opacity: busy ? 0.6 : pressed ? 0.6 : 1 },
          ]}
        >
          {busy ? (
            <>
              <ActivityIndicator size="small" color={colors.textSecondary} />
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                正在分析近期备注…
              </Text>
            </>
          ) : (
            <Text style={{ color: colors.primary, fontSize: 13, fontWeight: '500' }}>
              重新分析
            </Text>
          )}
        </Pressable>
      </View>

      {additions.map((item) => {
        const badgeColor = colors.income;
        return (
          <View
            key={item.key}
            style={[styles.itemCard, { borderTopColor: colors.border }]}
          >
            <View style={styles.badgeRow}>
              <View
                style={[
                  styles.badge,
                  { backgroundColor: withAlpha(badgeColor, 0.14) },
                ]}
              >
                <Text style={{ color: badgeColor, fontSize: 11, fontWeight: '600' }}>
                  建议新增
                </Text>
              </View>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                {TYPE_LABELS[item.type]}
                {item.parentCategoryName ? ` · 归入：${item.parentCategoryName}` : ' · 顶级分类'}
              </Text>
            </View>

            <View style={styles.identityRow}>
              <IconBubble name={item.icon} color={item.color} size={36} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                  {item.name}
                </Text>
                <Text
                  style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}
                >
                  {item.reason}
                </Text>
              </View>
            </View>

            {item.sampleNotes.length > 0 ? (
              <View style={styles.chipsRow}>
                {item.sampleNotes.map((sample) => (
                  <View
                    key={sample}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: colors.rail,
                      },
                    ]}
                  >
                    <Text
                      style={{ color: colors.textSecondary, fontSize: 11 }}
                      numberOfLines={1}
                    >
                      {sample}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}

            <View style={styles.actionsRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`采纳新增 ${item.name}`}
                disabled={adoptAdd.isPending}
                onPress={() => onAdoptAdd(item)}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  {
                    backgroundColor: colors.primary,
                    opacity: adoptAdd.isPending ? 0.6 : pressed ? 0.8 : 1,
                  },
                ]}
              >
                <Text
                  style={{ color: colors.onPrimary, fontSize: 13, fontWeight: '600' }}
                >
                  采纳新增
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`忽略新增建议 ${item.name}`}
                onPress={() => onDismiss(item.key)}
                style={({ pressed }) => [
                  styles.ghostBtn,
                  { borderColor: colors.border, opacity: pressed ? 0.6 : 1 },
                ]}
              >
                <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                  忽略
                </Text>
              </Pressable>
            </View>
          </View>
        );
      })}

      {removals.map((item) => {
        const badgeColor = colors.expense;
        const usageText =
          item.totalTxCount === 0
            ? '近180天 0 笔 · 从未使用'
            : `近180天 ${item.txCount180d} 笔 · 共 ${item.totalTxCount} 笔`;
        return (
          <View
            key={item.key}
            style={[styles.itemCard, { borderTopColor: colors.border }]}
          >
            <View style={styles.badgeRow}>
              <View
                style={[
                  styles.badge,
                  { backgroundColor: withAlpha(badgeColor, 0.14) },
                ]}
              >
                <Text style={{ color: badgeColor, fontSize: 11, fontWeight: '600' }}>
                  建议移除
                </Text>
              </View>
              <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                {TYPE_LABELS[item.type]}
                {item.parentCategoryName ? ` · ${item.parentCategoryName}` : ''}
              </Text>
            </View>

            <View style={styles.identityRow}>
              <IconBubble
                name={resolveIconKey(item.icon, 'category')}
                color={item.color}
                size={36}
              />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                  {item.categoryName}
                </Text>
                <Text style={{ color: colors.warning, fontSize: 12, marginTop: 2 }}>
                  {usageText}
                </Text>
              </View>
            </View>

            <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 6 }}>
              {item.reason}
              {item.mergeTargetName ? `（可改记至「${item.mergeTargetName}」）` : ''}
            </Text>

            <View style={styles.actionsRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`归档移除 ${item.categoryName}`}
                disabled={adoptRemove.isPending}
                onPress={() => onAdoptRemove(item)}
                style={({ pressed }) => [
                  styles.removeBtn,
                  {
                    borderColor: withAlpha(colors.expense, 0.55),
                    backgroundColor: withAlpha(colors.expense, 0.08),
                    opacity: adoptRemove.isPending ? 0.6 : pressed ? 0.72 : 1,
                  },
                ]}
              >
                <Text style={{ color: colors.expense, fontSize: 13, fontWeight: '600' }}>
                  归档移除
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`忽略移除建议 ${item.categoryName}`}
                onPress={() => onDismiss(item.key)}
                style={({ pressed }) => [
                  styles.ghostBtn,
                  { borderColor: colors.border, opacity: pressed ? 0.6 : 1 },
                ]}
              >
                <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                  忽略
                </Text>
              </Pressable>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  compactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 12,
    minHeight: 52,
  },
  compactLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  compactButton: {
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 12,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  countBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 32,
    paddingHorizontal: 6,
    justifyContent: 'center',
  },
  itemCard: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  chip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    maxWidth: 140,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 10,
  },
  primaryBtn: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeBtn: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostBtn: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
