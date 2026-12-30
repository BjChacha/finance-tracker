import { useState } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { ContrastProgressBar } from '@/components/motion/contrast-progress-bar';
import { RollingNumber } from '@/components/motion/rolling-number';
import { useBudgetStatus } from '@/features/budgets';
import { useCategoryBreakdown } from '@/features/stats/hooks';
import type { CategorySlice } from '@/features/stats/repository';
import { ShareBarChart } from '@/features/stats/charts/ShareBarChart';
import { spendingDriver } from '@/features/stats/spending-comparison';
import { useTransactionTotals } from '@/features/transactions/hooks';
import { amountChange, type DateRange, type PeriodSelection } from '@/lib/analytics-range';
import { dayjs } from '@/lib/date';
import { formatCentsWithSymbol } from '@/lib/money';
import { trendColor } from '@/lib/trend';
import { useTheme } from '@/theme';
import { Amount, dashboardStyles, QueryNotice } from './components';
import { dashboardText as copy } from './labels';

export function SpendingOverview({
  range,
  comparison,
  comparisonClamped = false,
  selection,
  onTransactions,
  onCategory,
}: {
  range: DateRange;
  /** 「全部时间」口径下没有上一个可比周期，此时对比类内容整块隐藏 */
  comparison: DateRange | null;
  /** 本期未走完时上期被钳到「同期」口径，环比标签随之切换 */
  comparisonClamped?: boolean;
  selection: PeriodSelection;
  onTransactions: (type: 'expense' | 'income') => void;
  onCategory: (category: CategorySlice) => void;
}) {
  const { colors } = useTheme();
  const router = useRouter();
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(
    null,
  );
  const comparable = comparison !== null;
  const totals = useTransactionTotals({ range });
  const previous = useTransactionTotals(
    { range: comparison ?? range },
    comparable,
  );
  const categories = useCategoryBreakdown(range, 'expense');
  const previousCategories = useCategoryBreakdown(
    comparison ?? range,
    'expense',
    undefined,
    comparable,
  );
  const budget = useBudgetStatus(selection.period, selection.key, comparable);
  const driver =
    comparable && categories.data && previousCategories.data
      ? spendingDriver(categories.data, previousCategories.data)
      : null;
  const change =
    comparable && totals.data && previous.data
      ? amountChange(totals.data.expense, previous.data.expense)
      : null;
  const selectedCategory =
    categories.data?.find((item) => item.categoryId === selectedCategoryId) ??
    null;
  const totalBudget = budget.data?.total;
  const remaining = totalBudget ? totalBudget.amount - totalBudget.spent : null;
  const comparisonStart = comparison
    ? dayjs(comparison.start).format(
        comparison.start.slice(0, 4) === range.start.slice(0, 4)
          ? 'MM.DD'
          : 'YYYY.MM.DD',
      )
    : null;
  // 区间跨年时（「全部时间」）必须带年份，否则 2019→2026 的历史会显示成「10.09—11.11」
  const crossYear = range.start.slice(0, 4) !== range.end.slice(0, 4);
  const rangeFmt = crossYear ? 'YYYY.MM.DD' : 'MM.DD';
  return (
    <View style={{ gap: 12 }}>
      <View style={dashboardStyles.between}>
        <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
          {copy.periodExpense}
        </Text>
        <Text
          style={{
            color: colors.textSecondary,
            fontSize: 10,
            flexShrink: 1,
            textAlign: 'right',
          }}
        >
          {dayjs(range.start).format(rangeFmt)}—
          {dayjs(range.end).format(rangeFmt)}
          {comparison && comparisonStart
            ? ` · ${copy.versus} ${comparisonStart}—${dayjs(comparison.end).format('MM.DD')}${comparisonClamped ? copy.samePeriodSuffix : ''}`
            : ` · ${copy.allHistory}`}
        </Text>
      </View>
      <QueryNotice queries={[totals, previous]} />
      {totals.data && (change || !comparable) && (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${copy.periodExpense} ${copy.details}`}
            onPress={() => onTransactions('expense')}
          >
            <RollingNumber
              value={totals.data.expense}
              formatted={formatCentsWithSymbol(totals.data.expense)}
              fontSize={36}
              fontWeight="600"
              letterSpacing={-0.8}
              color={colors.text}
              selectable
            />
            {change && (
              <Text
                style={{
                  color: trendColor(change.delta, false, colors),
                  fontSize: 12,
                  marginTop: 3,
                }}
              >
                {change.delta === 0
                  ? copy.sameSpending
                  : `${change.percent === null ? copy.newExpense : comparisonClamped ? copy.versusPreviousSamePeriod : copy.versusPrevious} ${change.delta > 0 ? '+' : ''}${formatCentsWithSymbol(change.delta)}${change.percent === null ? '' : ` (${change.percent > 0 ? '+' : ''}${change.percent}%)`}`}
              </Text>
            )}
          </Pressable>
          <View style={{ flexDirection: 'row', gap: 24 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${copy.income} ${copy.details}`}
              onPress={() => onTransactions('income')}
              style={{ flex: 1 }}
            >
              <Amount label={copy.income} value={totals.data.income} />
            </Pressable>
            <View style={{ flex: 1 }}>
              <Amount
                label={copy.surplus}
                value={totals.data.income - totals.data.expense}
              />
            </View>
          </View>
        </>
      )}
      <QueryNotice queries={[budget]} />
      {budget.data && comparable && (
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            router.push({ pathname: '/budgets', params: selection })
          }
          style={{ minHeight: 44, justifyContent: 'center', gap: 7 }}
        >
          <View style={dashboardStyles.between}>
            <Text
              numberOfLines={1}
              style={{
                color: colors.textSecondary,
                fontSize: 11,
                flexShrink: 1,
              }}
            >
              {remaining === null
                ? copy.budgetSetup
                : remaining < 0
                  ? copy.overBudget
                  : copy.budgetLeft}
              {remaining !== null &&
                ` ${formatCentsWithSymbol(Math.abs(remaining))}`}
            </Text>
            <Text
              numberOfLines={1}
              style={{
                color:
                  remaining !== null && remaining < 0
                    ? colors.expense
                    : colors.textSecondary,
                fontSize: 11,
                flexShrink: 1,
                textAlign: 'right',
              }}
            >
              {totalBudget ? `${copy.usedBudget} ${totalBudget.pct}%` : '›'}
            </Text>
          </View>
          {totalBudget && (
            <ContrastProgressBar
              percent={totalBudget.pct}
              color={totalBudget.pct >= 100 ? colors.expense : colors.primary}
              height={4}
            />
          )}
        </Pressable>
      )}
      <QueryNotice queries={[categories, previousCategories]} />
      {categories.data && categories.data.length > 1 && (
        <View style={{ gap: 8 }}>
          <ShareBarChart
            items={categories.data.map((item) => ({
              id: item.categoryId,
              label: item.name,
              value: item.total,
              color: item.color,
            }))}
            selectedId={selectedCategoryId}
            onSelect={setSelectedCategoryId}
            height={12}
          />
          {selectedCategory && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${selectedCategory.name} ${formatCentsWithSymbol(selectedCategory.total)} ${selectedCategory.pct}% ${copy.details}`}
              onPress={() => onCategory(selectedCategory)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                minHeight: 44,
                paddingHorizontal: 12,
                paddingVertical: 8,
                backgroundColor: colors.card,
                borderRadius: 10,
              }}
            >
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: selectedCategory.color,
                }}
              />
              <Text
                numberOfLines={1}
                style={{ flex: 1, color: colors.text, fontSize: 12 }}
              >
                {selectedCategory.name} ·{' '}
                {formatCentsWithSymbol(selectedCategory.total)} ·{' '}
                {selectedCategory.pct}%
              </Text>
              <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '600' }}>
                {copy.details}
              </Text>
            </Pressable>
          )}
        </View>
      )}
      {driver && (
        <Pressable
          accessibilityRole="button"
          onPress={() => onCategory(driver.category)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            minHeight: 44,
            paddingHorizontal: 12,
            paddingVertical: 9,
            backgroundColor: colors.card,
            borderRadius: 10,
          }}
        >
          <View
            style={{
              width: 3,
              alignSelf: 'stretch',
              backgroundColor: driver.category.color,
              borderRadius: 2,
            }}
          />
          <Text
            style={{
              flex: 1,
              fontSize: 12,
              lineHeight: 19,
              color: colors.text,
            }}
          >
            <Text style={{ color: colors.textSecondary }}>
              {copy.mainChange} ·{' '}
            </Text>
            {driver.category.name}{' '}
            {driver.delta > 0 ? copy.increased : copy.decreased}{' '}
            {formatCentsWithSymbol(Math.abs(driver.delta))}
          </Text>
          <Icon name="chevron-right" size={14} color={colors.textSecondary} />
        </Pressable>
      )}
    </View>
  );
}
