import { useEffect, useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { ChartStage } from '@/components/motion/chart-stage';
import { ScalePressable } from '@/components/motion/scale-pressable';
import { zh } from '@/i18n/zh';
import { dayjs } from '@/lib/date';
import { fireSelectionHaptic } from '@/lib/haptics';
import { formatCentsWithSymbol, formatCompactCents } from '@/lib/money';
import { motion, useTheme, withAlpha } from '@/theme';
import { heatLevel } from '../transform';
import { dashboardChartLayout } from './chart-layout';

export type HeatDay = {
  dateKey: string;
  expense: number;
  income: number;
};

export type CalendarHeatProps = {
  monthKey: string;
  cells: HeatDay[];
};

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const TOOLTIP_WIDTH = 168;
const TOOLTIP_HEIGHT = 68;
const TOOLTIP_OFFSET = 6;

function HeatCellView({
  dateKey,
  day,
  expense,
  income,
  levelColor,
  size,
  selected,
  onPress,
  onTouchStart,
}: {
  dateKey: string;
  day: number;
  expense: number;
  income: number;
  levelColor: string;
  size: number;
  selected: boolean;
  onPress: () => void;
  onTouchStart?: (event: GestureResponderEvent) => void;
}) {
  const theme = useTheme();
  const focus = useSharedValue(selected ? 1 : 0);
  useEffect(() => {
    focus.value = withSpring(selected ? 1 : 0, motion.spring.snappy);
  }, [focus, selected]);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + 0.07 * focus.value }],
    zIndex: selected ? 2 : 0,
  }));

  return (
    <Animated.View style={animatedStyle}>
      <ScalePressable
        accessibilityLabel={`${dateKey}, ${zh.tx.expense} ${formatCentsWithSymbol(expense)}, ${zh.tx.income} ${formatCentsWithSymbol(income)}`}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        android_ripple={{ color: withAlpha(theme.colors.primary, 0.12), borderless: false }}
        onPress={onPress}
        onPressIn={onTouchStart}
        pressedScale={0.94}
        style={[
          styles.cell,
          {
            backgroundColor: levelColor,
            borderColor: selected ? theme.colors.primary : theme.colors.border,
            height: size,
            width: size,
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
    </Animated.View>
  );
}

/**
 * 消费日历热力图：点按或横向滑动扫过日期查看当月每日金额；
 * 选中格弹簧聚焦，浮层胶囊显示精确日期与金额。
 */
export function CalendarHeat({ monthKey, cells }: CalendarHeatProps) {
  const theme = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const [selected, setSelected] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const gridRef = useRef<View>(null);
  const startRef = useRef<{
    gridX: number;
    gridY: number;
    pageX: number;
    pageY: number;
  } | null>(null);
  const scrubRef = useRef<(x: number, y: number) => void>(() => {});

  useEffect(() => {
    selectedRef.current = null;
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
    withAlpha(theme.colors.expense, 0.07),
    withAlpha(theme.colors.expense, 0.12),
    withAlpha(theme.colors.expense, 0.18),
    withAlpha(theme.colors.expense, 0.25),
  ];

  const selectDay = (next: string | null, haptic: boolean) => {
    if (selectedRef.current === next) return;
    selectedRef.current = next;
    setSelected(next);
    if (haptic) fireSelectionHaptic();
  };

  const scrubTo = (x: number, y: number) => {
    const col = Math.floor(x / (cellSize + gap));
    const row = Math.floor(y / (cellSize + gap));
    if (col < 0 || col > 6 || row < 0) return;
    const day = row * 7 + col - offset + 1;
    if (day < 1 || day > daysInMonth) return;
    selectDay(first.date(day).format('YYYY-MM-DD'), true);
  };
  scrubRef.current = scrubTo;

  const recordCellStart = (
    col: number,
    row: number,
    event: GestureResponderEvent,
  ) => {
    const native = event.nativeEvent;
    const step = cellSize + gap;
    startRef.current = {
      gridX: col * step + native.locationX,
      gridY: row * step + native.locationY,
      pageX: native.pageX,
      pageY: native.pageY,
    };
  };

  const scrubFromEvent = (event: GestureResponderEvent) => {
    const start = startRef.current;
    if (!start) return false;
    const native = event.nativeEvent;
    scrubRef.current(
      start.gridX + (native.pageX - start.pageX),
      start.gridY + (native.pageY - start.pageY),
    );
    return true;
  };

  // 不用 RNGH Pan 包裹整张网格：它会在 Android 拦截触摸流，导致外层 RN ScrollView
  // 无法纵向滚动。改为网格 PanResponder 仅在横向移动时从格子 Pressable 手中接管；
  // 纵向拖动交由 ScrollView 拦截，点按仍走格子自身的 Pressable。
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onStartShouldSetPanResponderCapture: () => false,
        onMoveShouldSetPanResponder: (_event, gesture) =>
          Math.abs(gesture.dx) >= 8 &&
          Math.abs(gesture.dx) > Math.abs(gesture.dy),
        onMoveShouldSetPanResponderCapture: (_event, gesture) =>
          Math.abs(gesture.dx) >= 8 &&
          Math.abs(gesture.dx) > Math.abs(gesture.dy),
        onPanResponderGrant: (event) => {
          if (scrubFromEvent(event)) return;
          // 从格子间隙/空白处起手：用网格在窗口中的位置换算坐标
          const grid = gridRef.current;
          if (grid && typeof grid.measureInWindow === 'function') {
            grid.measureInWindow((x, y) => {
              scrubRef.current(
                event.nativeEvent.pageX - x,
                event.nativeEvent.pageY - y,
              );
            });
          }
        },
        onPanResponderMove: (event) => {
          scrubFromEvent(event);
        },
        onPanResponderRelease: (event) => {
          scrubFromEvent(event);
          startRef.current = null;
        },
        onPanResponderTerminate: () => {
          startRef.current = null;
        },
        onPanResponderTerminationRequest: () => true,
      }),
    // cellSize / gap / offset / daysInMonth 都通过 ref 或稳定计算参与，
    // panResponder 本身只依赖 ref，保持稳定避免拖动中重建手势状态。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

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
              style={[
                styles.weekday,
                { color: theme.colors.textSecondary, width: cellSize },
              ]}
            >
              {weekday}
            </Text>
          ))}
        </View>

        <View
          ref={gridRef}
          {...panResponder.panHandlers}
          style={[styles.grid, { gap, width }]}
        >
          {Array.from({ length: offset }, (_, index) => (
            <View
              key={`empty-${index}`}
              style={{ height: cellSize, width: cellSize }}
            />
          ))}

          {Array.from({ length: daysInMonth }, (_, index) => {
            const day = index + 1;
            const dateKey = first.date(day).format('YYYY-MM-DD');
            const activity = activityByDay.get(dateKey);
            const expense = activity?.expense ?? 0;
            const income = activity?.income ?? 0;
            const level = heatLevel(expense, maxExpense);
            const isSelected = selected === dateKey;
            const gridIndex = offset + index;

            return (
              <HeatCellView
                key={dateKey}
                dateKey={dateKey}
                day={day}
                expense={expense}
                income={income}
                levelColor={levelColors[level]}
                size={cellSize}
                selected={isSelected}
                onPress={() => selectDay(isSelected ? null : dateKey, true)}
                onTouchStart={(event) =>
                  recordCellStart(
                    gridIndex % 7,
                    Math.floor(gridIndex / 7),
                    event,
                  )
                }
              />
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
                  <Text
                    style={[styles.tooltipLabel, { color: theme.colors.expense }]}
                  >
                    {zh.tx.expense}
                  </Text>
                  <Text
                    style={[styles.tooltipAmount, { color: theme.colors.text }]}
                  >
                    {formatCentsWithSymbol(selectedCell.expense)}
                  </Text>
                </View>
                <View style={styles.tooltipRow}>
                  <Text
                    style={[styles.tooltipLabel, { color: theme.colors.income }]}
                  >
                    {zh.tx.income}
                  </Text>
                  <Text
                    style={[styles.tooltipAmount, { color: theme.colors.text }]}
                  >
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
