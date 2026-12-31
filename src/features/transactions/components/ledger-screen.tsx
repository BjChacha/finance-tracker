import { FlashList } from '@shopify/flash-list';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { ScalePressable } from '@/components/motion/scale-pressable';
import { useFloatingTabBarInset } from '@/components/navigation/floating-tab-bar';
import {
  Amount,
  Card,
  dashboardStyles,
  QueryNotice,
  TextAction,
} from '@/features/dashboard/components';
import { dashboardText as copy } from '@/features/dashboard/labels';
import { formatDayHeader } from '@/lib/date';
import { formatCentsWithSymbol } from '@/lib/money';
import { useTodayKey } from '@/lib/use-today-key';
import { typography, useTheme, withAlpha } from '@/theme';
import { TRANSFER_FEES_ID, type TxFilters } from '../filters';
import {
  useDaySummary,
  useTransactionDailyTotals,
  useTransactionPages,
} from '../hooks';
import {
  aggregateLedger,
  buildLedgerItems,
  type LedgerItem,
} from '../ledger-model';
import { TransactionRow } from './TransactionRow';

const EMPTY_ROWS: LedgerItem[] = [];

function ledgerKeyExtractor(item: LedgerItem) {
  return `${item.kind}-${item.key}`;
}

function ledgerItemType(item: LedgerItem) {
  return item.kind;
}

export function LedgerScreen({
  filters,
  tab = false,
  invalid = false,
}: {
  filters: TxFilters;
  tab?: boolean;
  invalid?: boolean;
}) {
  const { colors } = useTheme();
  const today = useTodayKey();
  const tabInset = useFloatingTabBarInset();
  const pages = useTransactionPages(filters, !invalid);
  const totals = useTransactionDailyTotals(filters, !invalid);
  const todaySummary = useDaySummary(today);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(
    () => [
      ...new Map(
        (pages.data?.pages.flatMap((page) => page.items) ?? []).map((row) => [
          row.id,
          row,
        ]),
      ).values(),
    ],
    [pages.data],
  );
  const { summary, groups } = useMemo(
    () => aggregateLedger(totals.data ?? []),
    [totals.data],
  );
  const items = useMemo(
    () => buildLedgerItems(rows, groups, collapsed),
    [rows, groups, collapsed],
  );
  const toggle = useCallback(
    (key: string) =>
      setCollapsed((current) => {
        const next = new Set(current);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
    [],
  );
  const hasNextPage = pages.hasNextPage;
  const isFetchingNextPage = pages.isFetchingNextPage;
  const isPagesError = pages.isError;
  const fetchNextPage = pages.fetchNextPage;
  const loadNext = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isPagesError)
      void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isPagesError, fetchNextPage]);
  const feeOnly =
    filters.categoryId === TRANSFER_FEES_ID || filters.type === 'expense';
  const ready =
    !invalid && !totals.isPending && !totals.isError && !pages.isPending;
  const renderItem = useCallback(
    ({ item, index }: { item: LedgerItem; index: number }) => {
    if (item.kind === 'transaction') {
      const dayKey = item.transaction.dateKey;
      const next = items[index + 1];
      const isLastInDay =
        !next || next.kind !== 'transaction' || next.transaction.dateKey !== dayKey;
      const cardBorder =
        dayKey === today ? withAlpha(colors.primary, 0.5) : colors.border;
      return (
        <View
          style={{
            marginHorizontal: 16,
            paddingHorizontal: 14,
            backgroundColor: colors.card,
            borderLeftWidth: StyleSheet.hairlineWidth,
            borderRightWidth: StyleSheet.hairlineWidth,
            borderColor: cardBorder,
            borderBottomWidth: isLastInDay ? StyleSheet.hairlineWidth : 0,
            borderBottomLeftRadius: isLastInDay ? 16 : 0,
            borderBottomRightRadius: isLastInDay ? 16 : 0,
            overflow: 'hidden',
          }}
        >
          {item.transaction.dateKey > today && (
            <Text
              style={{
                ...typography.caption,
                color: colors.textSecondary,
                paddingTop: 8,
              }}
            >
              {copy.future}
            </Text>
          )}
          <TransactionRow
            tx={item.transaction}
            expenseContribution={feeOnly}
            showBaseAmount
            showDivider={!isLastInDay}
          />
        </View>
      );
    }
    const title = item.kind === 'day' ? formatDayHeader(item.key) : item.key;
    const isToday = item.kind === 'day' && item.key === today;
    const isDay = item.kind === 'day';
    const isYear = item.kind === 'year';

    // 年/月只做轻量折叠标题，不再各占一张卡片；真正的分组卡是「日头 + 当日交易行」同一圆角容器
    if (!isDay) {
      return (
        <ScalePressable
          pressedScale={0.99}
          accessibilityRole="button"
          accessibilityState={{ expanded: !item.collapsed }}
          accessibilityLabel={title}
          onPress={() => toggle(item.key)}
          style={{
            marginHorizontal: 16,
            marginTop: isYear ? 6 : 0,
            paddingHorizontal: 12,
            paddingVertical: isYear ? 6 : 4,
          }}
        >
          <View style={dashboardStyles.between}>
            <View style={[dashboardStyles.row, { gap: 6 }]}>
              <Icon
                name={item.collapsed ? 'chevron-right' : 'chevron-down'}
                size={14}
                color={colors.textSecondary}
              />
              <Text
                style={{
                  color: colors.textSecondary,
                  fontWeight: isYear ? '600' : '500',
                  fontSize: isYear ? 13 : 12,
                  letterSpacing: 0.2,
                }}
              >
                {title}
              </Text>
            </View>
            <Text style={{ color: colors.textSecondary, ...typography.caption }}>
              {item.count} {copy.count}
            </Text>
          </View>
        </ScalePressable>
      );
    }

    const expanded = !item.collapsed;
    const cardBorder = isToday ? withAlpha(colors.primary, 0.5) : colors.border;
    return (
      <ScalePressable
        pressedScale={0.995}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={title}
        onPress={() => toggle(item.key)}
        style={{
          marginHorizontal: 16,
          marginTop: 6,
          paddingHorizontal: 12,
          paddingVertical: 10,
          backgroundColor: colors.card,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: cardBorder,
          borderBottomWidth: expanded ? 0 : StyleSheet.hairlineWidth,
          borderTopLeftRadius: 16,
          borderTopRightRadius: 16,
          borderBottomLeftRadius: expanded ? 0 : 16,
          borderBottomRightRadius: expanded ? 0 : 16,
          gap: 4,
        }}
      >
        <View style={dashboardStyles.between}>
          <View style={[dashboardStyles.row, { gap: 8 }]}>
            <Icon
              name={item.collapsed ? 'chevron-right' : 'chevron-down'}
              size={14}
              color={isToday ? colors.primary : colors.textSecondary}
            />
            <Text
              style={{
                color: isToday ? colors.primary : colors.text,
                fontWeight: '600',
                fontSize: 15,
              }}
            >
              {title}
            </Text>
          </View>
          <Text style={{ color: colors.textSecondary, ...typography.caption }}>
            {item.count} {copy.count}
          </Text>
        </View>
        <Text style={{ color: colors.textSecondary, ...typography.footnote }}>
          {copy.expense} {formatCentsWithSymbol(item.expense)} · {copy.income}{' '}
          {formatCentsWithSymbol(item.income)}
        </Text>
      </ScalePressable>
    );
  }, [colors, feeOnly, items, today, toggle]);
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <FlashList
        data={ready ? items : EMPTY_ROWS}
        renderItem={renderItem}
        keyExtractor={ledgerKeyExtractor}
        getItemType={ledgerItemType}
        onEndReached={loadNext}
        onEndReachedThreshold={0.4}
        contentContainerStyle={{ paddingBottom: tab ? tabInset : 32 }}
        ListHeaderComponent={
          <View style={dashboardStyles.content}>
            {tab && (
              <Card title={copy.today}>
                <QueryNotice queries={[todaySummary]} />
                {todaySummary.data && (
                  <View style={dashboardStyles.row}>
                    <Amount
                      label={copy.todayIncome}
                      value={todaySummary.data.income}
                      color={
                        todaySummary.data.income > 0
                          ? colors.income
                          : colors.textSecondary
                      }
                    />
                    <Amount
                      label={copy.todayExpense}
                      value={todaySummary.data.expense}
                      color={
                        todaySummary.data.expense > 0
                          ? colors.expense
                          : colors.textSecondary
                      }
                    />
                    <Amount
                      label={copy.todayNet}
                      value={
                        todaySummary.data.income - todaySummary.data.expense
                      }
                    />
                  </View>
                )}
              </Card>
            )}
            {invalid ? (
              <Text accessibilityRole="alert" style={{ color: colors.expense }}>
                {copy.invalidFilter}
              </Text>
            ) : (
              <>
                <QueryNotice queries={[totals, pages]} />
                {/* 合计看板只服务于筛选后的明细页；流水页签的口径是全量，
                    已迁到「我的」页（避免同一份数字在两处维护）。 */}
                {!tab && ready && (
                  <Card title={`${summary.count} ${copy.count}`}>
                    <Text style={{ color: colors.textSecondary, ...typography.footnote }}>
                      {filters.range
                        ? `${filters.range.start} — ${filters.range.end}`
                        : copy.unfiltered}
                    </Text>
                    <View style={dashboardStyles.row}>
                      {filters.type !== 'expense' &&
                        filters.categoryId !== TRANSFER_FEES_ID && (
                          <Amount
                            label={copy.totalIncome}
                            value={summary.income}
                            color={colors.income}
                          />
                        )}
                      {filters.type !== 'income' && (
                        <Amount
                          label={copy.totalExpense}
                          value={summary.expense}
                          color={colors.expense}
                        />
                      )}
                      {!filters.type && !filters.categoryId && (
                        <Amount
                          label={copy.surplus}
                          value={summary.income - summary.expense}
                        />
                      )}
                    </View>
                  </Card>
                )}
              </>
            )}
          </View>
        }
        ListEmptyComponent={
          ready && !pages.isError ? (
            <Text
              style={{
                textAlign: 'center',
                color: colors.textSecondary,
                padding: 24,
              }}
            >
              {copy.noTransactions}
            </Text>
          ) : null
        }
        ListFooterComponent={
          pages.hasNextPage && !invalid ? (
            <View style={{ alignItems: 'center', padding: 16 }}>
              <TextAction
                label={pages.isFetchingNextPage ? copy.loading : copy.loadMore}
                onPress={loadNext}
              />
            </View>
          ) : null
        }
      />
    </View>
  );
}
