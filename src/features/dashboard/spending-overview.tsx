import { useState } from 'react';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { ContrastProgressBar } from '@/components/motion/contrast-progress-bar';
import { RollingNumber } from '@/components/motion/rolling-number';
import { ScalePressable } from '@/components/motion/scale-pressable';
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
import { radius, typography, useTheme } from '@/theme';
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
  const surfaceBorder = colors.border;
  return (
    <View style={{ gap: 14 }}>
      {/* 主视觉卡：本期支出 + 环比 + 收入/结余；预算收进卡内底部行，不再单独占一张空卡 */}
      <View
        style={[
          styles.heroCard,
          { backgroundColor: colors.card, borderColor: surfaceBorder },
        ]}
      >
        <View style={dashboardStyles.between}>
          <Text style={[styles.overline, { color: colors.textSecondary }]}>
            {copy.periodExpense}
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.range, { color: colors.textSecondary }]}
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
            <ScalePressable
              accessibilityRole="button"
              accessibilityLabel={`${copy.periodExpense} ${copy.details}`}
              onPress={() => onTransactions('expense')}
              style={{ gap: 4 }}
            >
              <RollingNumber
                value={totals.data.expense}
                formatted={formatCentsWithSymbol(totals.data.expense)}
                fontSize={36}
                fontWeight="700"
                letterSpacing={-0.8}
                color={colors.text}
                selectable
              />
              {change && (
                <Text
                  style={{
                    color: trendColor(change.delta, false, colors),
                    ...typography.subhead,
                  }}
                >
                  {change.delta === 0
                    ? copy.sameSpending
                    : `${change.percent === null ? copy.newExpense : comparisonClamped ? copy.versusPreviousSamePeriod : copy.versusPrevious} ${change.delta > 0 ? '+' : ''}${formatCentsWithSymbol(change.delta)}${change.percent === null ? '' : ` (${change.percent > 0 ? '+' : ''}${change.percent}%)`}`}
                </Text>
              )}
            </ScalePressable>
            <View
              style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }}
            />
            <View style={{ flexDirection: 'row', gap: 24 }}>
              <ScalePressable
                accessibilityRole="button"
                accessibilityLabel={`${copy.income} ${copy.details}`}
                onPress={() => onTransactions('income')}
                style={{ flex: 1 }}
              >
                <Amount label={copy.income} value={totals.data.income} />
              </ScalePressable>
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
          <ScalePressable
            accessibilityRole="button"
            onPress={() =>
              router.push({ pathname: '/budgets', params: selection })
            }
            style={{
              minHeight: 44,
              justifyContent: 'center',
              gap: 8,
              paddingTop: 12,
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: colors.border,
            }}
          >
            <View style={dashboardStyles.between}>
              <Text
                numberOfLines={1}
                style={[styles.meta, { color: colors.textSecondary, flexShrink: 1 }]}
              >
                {remaining === null
                  ? copy.budgetUnset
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
                      : totalBudget
                        ? colors.textSecondary
                        : colors.primary,
                  ...typography.footnote,
                  fontWeight: totalBudget ? '400' : '600',
                  flexShrink: 1,
                  textAlign: 'right',
                }}
              >
                {totalBudget
                  ? `${copy.usedBudget} ${totalBudget.pct}%`
                  : copy.budgetSetup}
              </Text>
            </View>
            {totalBudget && (
              <ContrastProgressBar
                percent={totalBudget.pct}
                color={totalBudget.pct >= 100 ? colors.expense : colors.primary}
                height={4}
              />
            )}
          </ScalePressable>
        )}
      </View>

      <QueryNotice queries={[categories, previousCategories]} />
      {categories.data && categories.data.length > 1 && (
        <View style={{ gap: 4 }}>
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
            <ScalePressable
              accessibilityRole="button"
              accessibilityLabel={`${selectedCategory.name} ${formatCentsWithSymbol(selectedCategory.total)} ${selectedCategory.pct}% ${copy.details}`}
              onPress={() => onCategory(selectedCategory)}
              style={[styles.listRow, { borderTopColor: colors.border }]}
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
                style={{ flex: 1, color: colors.text, ...typography.subhead }}
              >
                {selectedCategory.name} ·{' '}
                {formatCentsWithSymbol(selectedCategory.total)} ·{' '}
                {selectedCategory.pct}%
              </Text>
              <Text
                style={{
                  color: colors.primary,
                  ...typography.subhead,
                  fontWeight: '600',
                }}
              >
                {copy.details}
              </Text>
            </ScalePressable>
          )}
        </View>
      )}
      {driver && (
        <ScalePressable
          accessibilityRole="button"
          onPress={() => onCategory(driver.category)}
          style={[styles.listRow, { borderTopColor: colors.border }]}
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
              ...typography.subhead,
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
          <Icon name="chevron-right" size={16} color={colors.textSecondary} />
        </ScalePressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    padding: 18,
    gap: 12,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
  },
  overline: { ...typography.overline },
  range: { ...typography.caption, flexShrink: 1, textAlign: 'right' },
  meta: { ...typography.footnote },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
