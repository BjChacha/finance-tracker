import { FlashList } from '@shopify/flash-list';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from '@/components/Icon';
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
import { useTheme, withAlpha } from '@/theme';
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
  const renderItem = useCallback(({ item }: { item: LedgerItem }) => {
    if (item.kind === 'transaction') {
      const isToday = item.transaction.dateKey === today;
      return (
        <View
          style={{
            marginHorizontal: 16,
            paddingHorizontal: 14,
            backgroundColor: colors.card,
            // 今天的交易加一道主色左沿：单日分组很多，仅靠日期标题难以快速定位。
            borderLeftWidth: isToday ? 2 : 0,
            borderLeftColor: withAlpha(colors.primary, 0.6),
          }}
        >
          {item.transaction.dateKey > today && (
            <Text
              style={{
                fontSize: 11,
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
          />
        </View>
      );
    }
    const title = item.kind === 'day' ? formatDayHeader(item.key) : item.key;
    const isToday = item.kind === 'day' && item.key === today;
    let headerBackground = colors.background;
    if (item.kind === 'year') headerBackground = colors.card;
    if (isToday) headerBackground = withAlpha(colors.primary, 0.12);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: !item.collapsed }}
        accessibilityLabel={title}
        onPress={() => toggle(item.key)}
        style={{
          paddingHorizontal: 20,
          paddingVertical: item.kind === 'day' ? 10 : 14,
          backgroundColor: headerBackground,
          borderLeftWidth: isToday ? 3 : 0,
          borderLeftColor: colors.primary,
          gap: 5,
        }}
      >
        <View style={dashboardStyles.between}>
          <View style={dashboardStyles.row}>
            <Icon
              name={item.collapsed ? 'chevron-right' : 'chevron-down'}
              size={16}
              color={isToday ? colors.primary : colors.textSecondary}
            />
            <Text
              style={{
                color: colors.text,
                fontWeight: isToday ? '700' : item.kind === 'day' ? '400' : '600',
                fontSize: item.kind === 'year' ? 17 : 13,
              }}
            >
              {title}
            </Text>
          </View>
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
            {item.count} {copy.count}
          </Text>
        </View>
        <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
          {copy.expense} {formatCentsWithSymbol(item.expense)} · {copy.income}{' '}
          {formatCentsWithSymbol(item.income)}
        </Text>
      </Pressable>
    );
  }, [colors, feeOnly, today, toggle]);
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
                      color={colors.income}
                    />
                    <Amount
                      label={copy.todayExpense}
                      value={todaySummary.data.expense}
                      color={colors.expense}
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
                    <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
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
