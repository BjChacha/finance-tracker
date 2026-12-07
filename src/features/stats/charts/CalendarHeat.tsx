import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ChartStage } from '@/components/motion/chart-stage';
import { ScalePressable } from '@/components/motion/scale-pressable';
import { zh } from '@/i18n/zh';
import { dayjs } from '@/lib/date';
import { formatCentsWithSymbol, formatCompactCents } from '@/lib/money';
import { useTheme } from '@/theme';
import { heatLevel } from '../transform';
import { dashboardChartLayout } from './chart-layout';

export type HeatDay = {
  dateKey: string;
  expense: number;
  income: number;
};

type Props = {
  monthKey: string;
  cells: HeatDay[];
};

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const TOOLTIP_WIDTH = 168;
const TOOLTIP_HEIGHT = 68;
const TOOLTIP_OFFSET = 6;

export function CalendarHeat({ monthKey, cells }: Props) {
  const theme = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    setSelected(null);
  }, [monthKey]);

  const activityByDay = useMemo(
    () => new Map(cells.map((cell) => [cell.dateKey, cell])),
    [cells],
  );
  const maxExpense = useMemo(
    () => cells.reduce((max, cell) => Math.max(max, cell.expense), 0),
    [cells],
  );

  const first = dayjs(`${monthKey}-01`);
  const daysInMonth = first.daysInMonth();
  const offset = (first.day() + 6) % 7;
  const rows = Math.ceil((offset + daysInMonth) / 7);
  const gap = dashboardChartLayout.calendarGap;
  const width = Math.min(windowWidth - 64, 360);
  const cellSize = Math.floor((width - gap * 6) / 7);

  const levelColors = [
    // 无记录日与卡片同色，避免深色主题下出现突兀的黑色格子
    theme.colors.card,
    `${theme.colors.expense}12`,
    `${theme.colors.expense}1F`,
    `${theme.colors.expense}2E`,
    `${theme.colors.expense}40`,
  ];

  const selectedCell = selected
    ? (activityByDay.get(selected) ?? { dateKey: selected, expense: 0, income: 0 })
    : null;
  const selectedDay = selected ? Number(selected.slice(-2)) : null;
  const selectedIndex = selectedDay === null ? null : offset + selectedDay - 1;
  const selectedColumn = selectedIndex === null ? 0 : selectedIndex % 7;
  const selectedRow = selectedIndex === null ? 0 : Math.floor(selectedIndex / 7);
  const selectedCenterX = selectedColumn * (cellSize + gap) + cellSize / 2;
  const tooltipLeft = Math.max(
    0,
    Math.min(selectedCenterX - TOOLTIP_WIDTH / 2, width - TOOLTIP_WIDTH),
  );
  const tooltipTop =
    selectedRow >= Math.ceil(rows / 2)
      ? selectedRow * (cellSize + gap) - TOOLTIP_HEIGHT - TOOLTIP_OFFSET
      : (selectedRow + 1) * (cellSize + gap) + TOOLTIP_OFFSET;

  return (
    <ChartStage variant="fade">
      <View style={styles.wrap}>
        <View style={[styles.weekdays, { gap, width }]}>
          {WEEKDAYS.map((weekday) => (
            <Text
              key={weekday}
              allowFontScaling={false}
              style={[styles.weekday, { color: theme.colors.textSecondary, width: cellSize }]}
            >
              {weekday}
            </Text>
          ))}
        </View>

        <View style={[styles.grid, { gap, width }]}>
          {Array.from({ length: offset }, (_, index) => (
            <View key={`empty-${index}`} style={{ height: cellSize, width: cellSize }} />
          ))}

          {Array.from({ length: daysInMonth }, (_, index) => {
            const day = index + 1;
            const dateKey = first.date(day).format('YYYY-MM-DD');
            const activity = activityByDay.get(dateKey);
            const expense = activity?.expense ?? 0;
            const income = activity?.income ?? 0;
            const level = heatLevel(expense, maxExpense);
            const isSelected = selected === dateKey;

            return (
              <ScalePressable
                key={dateKey}
                accessibilityLabel={`${dateKey}, ${zh.tx.expense} ${formatCentsWithSymbol(expense)}, ${zh.tx.income} ${formatCentsWithSymbol(income)}`}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                android_ripple={{ color: `${theme.colors.primary}20`, borderless: false }}
                onPress={() => setSelected((current) => (current === dateKey ? null : dateKey))}
                pressedScale={0.94}
                style={[
                  styles.cell,
                  {
                    backgroundColor: levelColors[level],
                    borderColor: isSelected ? theme.colors.primary : theme.colors.border,
                    height: cellSize,
                    width: cellSize,
                  },
                ]}
              >
                <Text
                  allowFontScaling={false}
                  style={[styles.day, { color: theme.colors.text }]}
                >
                  {day}
                </Text>
                <Text
                  adjustsFontSizeToFit
                  allowFontScaling={false}
                  minimumFontScale={0.72}
                  numberOfLines={1}
                  style={[styles.amount, { color: theme.colors.expense }]}
                >
                  {expense > 0 ? `-${formatCompactCents(expense)}` : ' '}
                </Text>
                <Text
                  adjustsFontSizeToFit
                  allowFontScaling={false}
                  minimumFontScale={0.72}
                  numberOfLines={1}
                  style={[styles.amount, { color: theme.colors.income }]}
                >
                  {income > 0 ? `+${formatCompactCents(income)}` : ' '}
                </Text>
              </ScalePressable>
            );
          })}

          {selectedCell ? (
            <Pressable
              pointerEvents="none"
              style={[
                styles.tooltip,
                {
                  backgroundColor: theme.colors.card,
                  borderColor: theme.colors.border,
                  left: tooltipLeft,
                  top: tooltipTop,
                },
              ]}
            >
              <Text style={[styles.tooltipDate, { color: theme.colors.text }]}>
                {dayjs(selectedCell.dateKey).format('M月D日')}
              </Text>
              <View style={styles.tooltipRow}>
                <Text style={[styles.tooltipLabel, { color: theme.colors.expense }]}>
                  {zh.tx.expense}
                </Text>
                <Text style={[styles.tooltipAmount, { color: theme.colors.text }]}>
                  {formatCentsWithSymbol(selectedCell.expense)}
                </Text>
              </View>
              <View style={styles.tooltipRow}>
                <Text style={[styles.tooltipLabel, { color: theme.colors.income }]}>
                  {zh.tx.income}
                </Text>
                <Text style={[styles.tooltipAmount, { color: theme.colors.text }]}>
                  {formatCentsWithSymbol(selectedCell.income)}
                </Text>
              </View>
            </Pressable>
          ) : null}
        </View>
      </View>
    </ChartStage>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center' },
  weekdays: {
    flexDirection: 'row',
    marginBottom: 5,
  },
  weekday: {
    fontSize: 10,
    textAlign: 'center',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  cell: {
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
    overflow: 'hidden',
  },
  day: {
    fontSize: 11,
    fontWeight: '600',
  },
  amount: {
    fontSize: 8,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    maxWidth: '96%',
  },
  tooltip: {
    position: 'absolute',
    width: TOOLTIP_WIDTH,
    height: TOOLTIP_HEIGHT,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 2,
    boxShadow: '0 6px 18px rgba(0, 0, 0, 0.18)',
  },
  tooltipDate: {
    fontSize: 11,
    fontWeight: '600',
  },
  tooltipRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  tooltipLabel: {
    fontSize: 10,
  },
  tooltipAmount: {
    fontSize: 10,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
