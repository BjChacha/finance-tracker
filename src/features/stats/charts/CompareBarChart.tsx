import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@/theme';
import { ChartEmpty } from './ChartEmpty';
import { dashboardChartLayout } from './chart-layout';
import { VerticalBars } from './VerticalBars';

export type CompareGroup = {
  label: string;
  /** 分 */
  income: number;
  /** 分 */
  expense: number;
};

export type CompareBarChartProps = {
  data: CompareGroup[];
  incomeLabel: string;
  expenseLabel: string;
  /** 图表高度 */
  height?: number;
  /**
   * 最后一组是进行中的月份（数据只走到今天）时传 true：
   * 该组柱子降为半透明，避免矮一截被误读为「这个月花得少」。
   */
  dimLast?: boolean;
  /** 可选参考线（如月均 / 目标，单位：分） */
  reference?: { value: number; label?: string };
};

/**
 * 分组柱状图：每组 收入 vs 支出（自绘，带点选聚焦与浮动读数）。
 *
 * 支出柱用中性灰而非 expense 红——红色只表达「坏消息」（超支、赤字、支出上升），
 * 月度对比里的支出柱只是普通数据，不该整年都是红色（Sure money-flow 同款哲学）。
 */
export function CompareBarChart({
  data,
  incomeLabel,
  expenseLabel,
  height,
  dimLast,
  reference,
}: CompareBarChartProps) {
  const theme = useTheme();
  const hasData = data.some((d) => d.income !== 0 || d.expense !== 0);
  if (data.length === 0 || !hasData) return <ChartEmpty />;

  const expenseBarColor = theme.colors.textSecondary;

  return (
    <View>
      <View style={styles.legend}>
        <View style={[styles.dot, { backgroundColor: theme.colors.income }]} />
        <Text style={[styles.legendText, { color: theme.colors.textSecondary }]}>
          {incomeLabel}
        </Text>
        <View style={[styles.dot, { backgroundColor: expenseBarColor }]} />
        <Text style={[styles.legendText, { color: theme.colors.textSecondary }]}>
          {expenseLabel}
        </Text>
      </View>
      <VerticalBars
        groups={data.map((group) => ({
          label: group.label,
          values: [group.income, group.expense],
        }))}
        series={[
          { key: 'income', label: incomeLabel, color: theme.colors.income },
          { key: 'expense', label: expenseLabel, color: expenseBarColor },
        ]}
        height={height}
        dimLast={dimLast}
        reference={reference}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  legend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: dashboardChartLayout.legendGap,
  },
  dot: { width: 8, height: 8, borderRadius: 4, marginLeft: 8 },
  legendText: { fontSize: 12 },
});
