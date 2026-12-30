import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { ChartStage } from '@/components/motion/chart-stage';
import { GrowBar } from '@/components/motion/grow-bar';
import { ScalePressable } from '@/components/motion/scale-pressable';
import { StaggerItem } from '@/components/motion/stagger-item';
import { fireSelectionHaptic } from '@/lib/haptics';
import { formatCentsWithSymbol } from '@/lib/money';
import { motion, useTheme, withAlpha } from '@/theme';
import { ChartEmpty } from './ChartEmpty';
import { dashboardChartLayout } from './chart-layout';

export type HBarItem = {
  id: string;
  name: string;
  icon?: string;
  color: string;
  /** 分 */
  total: number;
  /** 占比 % */
  pct: number;
};

export type HBarListProps = {
  items: HBarItem[];
  /** 传入即整行可点（如排行榜下钻到该分类的流水） */
  onPress?: (id: string) => void;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
};

function HBarRow({
  item,
  index,
  max,
  selected,
  dimmed,
  onPress,
}: {
  item: HBarItem;
  index: number;
  max: number;
  selected: boolean;
  dimmed: boolean;
  onPress?: () => void;
}) {
  const theme = useTheme();
  const focus = useSharedValue(selected ? 1 : 0);
  const dim = useSharedValue(dimmed ? 1 : 0);

  useEffect(() => {
    focus.value = withSpring(selected ? 1 : 0, motion.spring.snappy);
    dim.value = withSpring(dimmed ? 1 : 0, motion.spring.snappy);
  }, [dim, dimmed, focus, selected]);

  const rowStyle = useAnimatedStyle(() => ({
    opacity: 1 - 0.52 * dim.value,
  }));
  const highlightStyle = useAnimatedStyle(() => ({
    opacity: focus.value,
  }));

  const body = (
    <>
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          styles.highlight,
          { backgroundColor: withAlpha(item.color, 0.14) },
          highlightStyle,
        ]}
      />
      <View style={styles.row}>
        <View
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: item.color,
            marginRight: 6,
          }}
        />
        <Text
          style={[styles.name, { color: theme.colors.text }]}
          numberOfLines={1}
        >
          {item.name}
        </Text>
        <Text style={[styles.pct, { color: theme.colors.textSecondary }]}>
          {`${item.pct}%`}
        </Text>
        <Text style={[styles.amount, { color: theme.colors.text }]}>
          {formatCentsWithSymbol(item.total)}
        </Text>
      </View>
      <GrowBar
        percent={(item.total / max) * 100}
        color={item.color}
        height={dashboardChartLayout.rankTrackHeight}
        trackColor={theme.colors.border}
        delay={Math.min(index * 40, 240)}
      />
    </>
  );

  return (
    <StaggerItem index={index} stagger={40} maxDelay={240}>
      <Animated.View style={[styles.rowWrap, rowStyle]}>
        {onPress ? (
          <ScalePressable
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={`${item.name} ${formatCentsWithSymbol(item.total)} ${item.pct}%`}
            onPress={onPress}
          >
            {body}
          </ScalePressable>
        ) : (
          <View accessible={false}>{body}</View>
        )}
      </Animated.View>
    </StaggerItem>
  );
}

/** 水平条列表（纯 View 自绘），用于账户分布/分类排行 */
export function HBarList({ items, onPress, selectedId, onSelect }: HBarListProps) {
  const [innerSelected, setInnerSelected] = useState<string | null>(null);
  const controlled = selectedId !== undefined;
  const activeId = controlled ? selectedId : innerSelected;
  if (items.length === 0) return <ChartEmpty />;
  const max = Math.max(...items.map((item) => item.total), 1);
  const activeExists =
    activeId != null && items.some((item) => item.id === activeId);
  const interactive = Boolean(onPress || onSelect);

  const select = (id: string) => {
    const next = activeId === id ? null : id;
    if (!controlled) setInnerSelected(next);
    fireSelectionHaptic();
    onSelect?.(next);
    onPress?.(id);
  };

  return (
    <ChartStage variant="fade">
      <View style={styles.list}>
        {items.map((item, index) => (
          <HBarRow
            key={item.id}
            item={item}
            index={index}
            max={max}
            selected={activeId === item.id}
            dimmed={activeExists && activeId !== item.id}
            onPress={interactive ? () => select(item.id) : undefined}
          />
        ))}
      </View>
    </ChartStage>
  );
}

const styles = StyleSheet.create({
  list: { gap: dashboardChartLayout.rankGap },
  rowWrap: { position: 'relative', borderRadius: 8 },
  highlight: { borderRadius: 8 },
  row: { flexDirection: 'row', alignItems: 'center', marginBottom: 2 },
  name: { flex: 1, fontSize: 14 },
  pct: { fontSize: 12, width: 52, textAlign: 'right' },
  amount: {
    fontSize: 13,
    fontVariant: ['tabular-nums'],
    minWidth: 84,
    textAlign: 'right',
  },
});
