import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';
import { ChartStage } from '@/components/motion/chart-stage';
import { RollingNumber } from '@/components/motion/rolling-number';
import { ScalePressable } from '@/components/motion/scale-pressable';
import { fireSelectionHaptic } from '@/lib/haptics';
import { formatAdaptiveCentsWithSymbol, formatCentsWithSymbol } from '@/lib/money';
import { motion, useTheme } from '@/theme';
import { ringSegmentPath } from './arc-geometry';
import { ChartEmpty } from './ChartEmpty';
import { buildDonutSlices, OTHER_SLICE_ID, type DonutSlice } from './donut-data';
import { dashboardText as copy } from '@/features/dashboard/labels';

export type { DonutSlice } from './donut-data';

const AnimatedPath = Animated.createAnimatedComponent(Path);

const SIZE = 200;
const CENTER = SIZE / 2;
const OUTER_RADIUS = 74;
const INNER_RADIUS = 54;

export type DonutChartProps = {
  data: DonutSlice[];
  centerLabel: string;
  onDetails?: (id: string) => void;
  /** 受控选中项（与外部图表联动时传入） */
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
};

function SliceArc({
  slice,
  startAngle,
  endAngle,
  selected,
  dimmed,
  onPress,
}: {
  slice: DonutSlice;
  startAngle: number;
  endAngle: number;
  selected: boolean;
  dimmed: boolean;
  onPress: () => void;
}) {
  const focus = useSharedValue(selected ? 1 : 0);
  const dim = useSharedValue(dimmed ? 1 : 0);

  useEffect(() => {
    focus.value = withSpring(selected ? 1 : 0, motion.spring.snappy);
    dim.value = withSpring(dimmed ? 1 : 0, motion.spring.snappy);
  }, [dim, dimmed, focus, selected]);

  const animatedProps = useAnimatedProps(() => {
    const outer = OUTER_RADIUS + 6 * focus.value;
    const inner = INNER_RADIUS + 1.5 * focus.value;
    return {
      d: ringSegmentPath(CENTER, CENTER, inner, outer, startAngle, endAngle),
      opacity: 1 - 0.72 * dim.value,
    };
  });

  return (
    <AnimatedPath
      d={ringSegmentPath(
        CENTER,
        CENTER,
        INNER_RADIUS,
        OUTER_RADIUS,
        startAngle,
        endAngle,
      )}
      fill={slice.color}
      animatedProps={animatedProps}
      onPress={onPress}
      accessible
      accessibilityLabel={`扇区：${slice.label} ${formatCentsWithSymbol(slice.value)} ${slice.pct}%`}
      testID={`donut-slice-${slice.id}`}
    />
  );
}

function LegendItem({
  slice,
  selected,
  dimmed,
  onPress,
}: {
  slice: DonutSlice;
  selected: boolean;
  dimmed: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const dim = useSharedValue(dimmed ? 1 : 0);
  useEffect(() => {
    dim.value = withSpring(dimmed ? 1 : 0, motion.spring.snappy);
  }, [dim, dimmed]);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: 1 - 0.52 * dim.value,
  }));

  return (
    <Animated.View style={[styles.itemWrap, animatedStyle]}>
      <ScalePressable
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={`${slice.label} ${formatCentsWithSymbol(slice.value)} ${slice.pct}%`}
        onPress={onPress}
        style={[
          styles.item,
          {
            borderColor: selected ? slice.color : colors.border,
            backgroundColor: selected ? colors.raised : 'transparent',
          },
        ]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: slice.color,
            }}
          />
          <Text style={{ color: colors.text, fontSize: 12, flex: 1 }}>
            {slice.label}
          </Text>
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
            {slice.pct}%
          </Text>
        </View>
        <Text
          style={{
            color: colors.textSecondary,
            fontSize: 12,
            marginLeft: 14,
            fontVariant: ['tabular-nums'],
          }}
        >
          {formatCentsWithSymbol(slice.value)}
        </Text>
      </ScalePressable>
    </Animated.View>
  );
}

/**
 * 环形占比图（自绘 SVG）：
 * 点扇区或图例聚焦——选中扇区弹簧外扩、其余变暗，中心滚动读数切换为该分类；
 * 支持与非受控/受控选中态联动（selectedId / onSelect）。
 */
export function DonutChart({
  data,
  centerLabel,
  onDetails,
  selectedId,
  onSelect,
}: DonutChartProps) {
  const { colors } = useTheme();
  const controlled = selectedId !== undefined;
  const [innerSelectedId, setInnerSelectedId] = useState<string | null>(null);
  const slices = useMemo(
    () => buildDonutSlices(data, colors.textSecondary),
    [data, colors.textSecondary],
  );
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const activeId = controlled ? selectedId : innerSelectedId;
  const selected = slices.find((slice) => slice.id === activeId);
  const activeExists = activeId != null && selected !== undefined;

  useEffect(() => {
    if (!controlled) setInnerSelectedId(null);
  }, [controlled, data]);

  if (total <= 0) return <ChartEmpty />;

  const select = (id: string) => {
    const next = activeId === id ? null : id;
    if (!controlled) setInnerSelectedId(next);
    fireSelectionHaptic();
    onSelect?.(next);
  };

  let cursor = 0;
  const arcs = slices.map((slice) => {
    const span = total > 0 ? (slice.value / total) * 360 : 0;
    const inset = slices.length > 1 ? Math.min(0.6, span * 0.18) : 0;
    const startAngle = cursor + inset;
    const endAngle = cursor + span - inset;
    cursor += span;
    return { slice, startAngle, endAngle };
  });

  const visibleIds = new Set(slices.map((slice) => slice.id));
  const remainder = data
    .filter((slice) => !visibleIds.has(slice.id) && slice.value > 0)
    .sort((a, b) => b.value - a.value);
  const displayValue = selected?.value ?? total;

  return (
    <ChartStage variant="scale">
      <View style={{ gap: 12 }}>
        <View
          style={{ alignItems: 'center' }}
          accessible
          accessibilityRole="image"
          accessibilityLabel={`${centerLabel} ${formatCentsWithSymbol(total)}`}
        >
          <View style={{ width: SIZE, height: SIZE }}>
            <Svg width={SIZE} height={SIZE}>
              <Circle
                cx={CENTER}
                cy={CENTER}
                r={(OUTER_RADIUS + INNER_RADIUS) / 2}
                stroke={colors.rail}
                strokeWidth={OUTER_RADIUS - INNER_RADIUS}
                fill="none"
              />
              {arcs.map(({ slice, startAngle, endAngle }) => (
                <SliceArc
                  key={slice.id}
                  slice={slice}
                  startAngle={startAngle}
                  endAngle={endAngle}
                  selected={selected?.id === slice.id}
                  dimmed={activeExists && selected?.id !== slice.id}
                  onPress={() => select(slice.id)}
                />
              ))}
            </Svg>
            <View
              pointerEvents="none"
              style={[
                styles.center,
                { left: CENTER - 56, top: CENTER - 56, width: 112, height: 112 },
              ]}
            >
              <Text
                numberOfLines={2}
                style={{
                  color: colors.textSecondary,
                  fontSize: 12,
                  textAlign: 'center',
                }}
              >
                {selected?.label ?? centerLabel}
              </Text>
              <RollingNumber
                value={displayValue}
                formatted={formatAdaptiveCentsWithSymbol(displayValue)}
                fontSize={17}
                fontWeight="700"
                color={colors.text}
                accessibilityLabel={formatCentsWithSymbol(displayValue)}
              />
              {selected ? (
                <Text
                  style={{ color: colors.textSecondary, fontSize: 12 }}
                >
                  {selected.pct}%
                </Text>
              ) : null}
            </View>
          </View>
        </View>
        <View style={styles.legend}>
          {slices.map((slice) => (
            <LegendItem
              key={slice.id}
              slice={slice}
              selected={activeId === slice.id}
              dimmed={activeExists && activeId !== slice.id}
              onPress={() => select(slice.id)}
            />
          ))}
        </View>
        {selected && selected.id !== OTHER_SLICE_ID && onDetails && (
          <Pressable
            accessibilityRole="button"
            onPress={() => onDetails(selected.id)}
            style={{
              minHeight: 44,
              justifyContent: 'center',
              alignItems: 'center',
            }}
          >
            <Text style={{ color: colors.primary, fontWeight: '600' }}>
              {selected.label} · {copy.details}
            </Text>
          </Pressable>
        )}
        {activeId === OTHER_SLICE_ID
          ? remainder.map((slice) => (
              <Pressable
                key={slice.id}
                accessibilityRole="button"
                onPress={() => onDetails?.(slice.id)}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                  minHeight: 44,
                }}
              >
                <Text
                  style={{ color: colors.textSecondary, flex: 1, fontSize: 12 }}
                >
                  {slice.label}
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  {formatCentsWithSymbol(slice.value)} ·{' '}
                  {Math.round((slice.value / total) * 1000) / 10}%
                </Text>
              </Pressable>
            ))
          : null}
      </View>
    </ChartStage>
  );
}

const styles = StyleSheet.create({
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 6,
  },
  itemWrap: { width: '49%' },
  item: {
    minHeight: 48,
    padding: 6,
    gap: 3,
    borderWidth: 1,
    borderRadius: 8,
  },
  center: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
});
