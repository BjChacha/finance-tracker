import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { ChartStage } from "@/components/motion/chart-stage";
import { ScalePressable } from "@/components/motion/scale-pressable";
import { formatCentsWithSymbol } from "@/lib/money";
import { motion, useTheme } from "@/theme";
import { ChartEmpty } from "./ChartEmpty";
import {
  shareBarLayout,
  type ShareBarSegment,
} from "./share-bar-layout";

export type ShareBarChartItem = {
  id: string;
  label: string;
  value: number;
  color: string;
};

export type ShareBarChartProps = {
  items: ShareBarChartItem[];
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  /** 是否附带明细列表（默认只画分段条） */
  showList?: boolean;
  formatValue?: (value: number) => string;
  height?: number;
  gap?: number;
};

function formatPct(pct: number): string {
  return `${Math.round(pct * 1000) / 10}%`;
}

function ShareSegment({
  item,
  segment,
  selected,
  dimmed,
  height,
  onPress,
}: {
  item: ShareBarChartItem;
  segment: ShareBarSegment;
  selected: boolean;
  dimmed: boolean;
  height: number;
  onPress: () => void;
}) {
  const focus = useSharedValue(selected ? 1 : 0);
  const dim = useSharedValue(dimmed ? 1 : 0);

  useEffect(() => {
    focus.value = withSpring(selected ? 1 : 0, motion.spring.snappy);
    dim.value = withSpring(dimmed ? 1 : 0, motion.spring.snappy);
  }, [dim, dimmed, focus, selected]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: 1 - 0.66 * dim.value,
    transform: [{ scaleY: 1 + 0.24 * focus.value }],
    backgroundColor: item.color,
  }));

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`占比条：${item.label} ${formatPct(segment.pct)}`}
      onPress={onPress}
      style={{
        position: "absolute",
        left: segment.start,
        top: 0,
        width: Math.max(1, segment.width),
        height,
        zIndex: selected ? 2 : 1,
      }}
    >
      <Animated.View
        style={[
          styles.segment,
          { borderRadius: Math.max(2, height / 3) },
          animatedStyle,
        ]}
      />
    </Pressable>
  );
}

function ShareListRow({
  item,
  pct,
  selected,
  dimmed,
  formatted,
  onPress,
}: {
  item: ShareBarChartItem;
  pct: number;
  selected: boolean;
  dimmed: boolean;
  formatted: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const dim = useSharedValue(dimmed ? 1 : 0);
  useEffect(() => {
    dim.value = withSpring(dimmed ? 1 : 0, motion.spring.snappy);
  }, [dim, dimmed]);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: 1 - 0.5 * dim.value,
  }));

  return (
    <Animated.View style={[{ width: "49%" }, animatedStyle]}>
      <ScalePressable
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={`${item.label} ${formatted} ${formatPct(pct)}`}
        onPress={onPress}
        style={[
          styles.listRow,
          {
            borderColor: selected ? item.color : colors.border,
            backgroundColor: selected ? colors.raised : "transparent",
          },
        ]}
      >
        <View style={styles.listTop}>
          <View
            style={[
              styles.dot,
              { backgroundColor: item.color },
            ]}
          />
          <Text
            numberOfLines={1}
            style={[styles.listLabel, { color: colors.text }]}
          >
            {item.label}
          </Text>
          <Text style={[styles.listPct, { color: colors.textSecondary }]}>
            {formatPct(pct)}
          </Text>
        </View>
        <Text style={[styles.listValue, { color: colors.textSecondary }]}>
          {formatted}
        </Text>
      </ScalePressable>
    </Animated.View>
  );
}

/**
 * 占比分段条（Cabochon Share Bar）：
 * 单条堆叠比例条 + 可选明细列表，两者共享选中态——点分段或点行都会让
 * 同一项高亮、其余项温和变暗。受控（selectedId/onSelect）或非受控均可。
 */
export function ShareBarChart({
  items,
  selectedId,
  onSelect,
  showList = false,
  formatValue = formatCentsWithSymbol,
  height = 14,
  gap = 2,
}: ShareBarChartProps) {
  const { colors } = useTheme();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [innerSelected, setInnerSelected] = useState<string | null>(null);
  const controlled = selectedId !== undefined;
  const activeId = controlled ? selectedId : innerSelected;
  const positive = items.filter(
    (item) => Number.isFinite(item.value) && item.value > 0,
  );
  const total = positive.reduce((sum, item) => sum + item.value, 0);
  const width = measuredWidth > 0 ? measuredWidth : 280;
  const segments = shareBarLayout(positive, width, { gap, minWidth: 2 });
  const activeIdExists =
    activeId != null && positive.some((item) => item.id === activeId);

  if (positive.length === 0 || total <= 0) return <ChartEmpty />;

  const select = (id: string) => {
    const next = activeId === id ? null : id;
    if (!controlled) setInnerSelected(next);
    onSelect?.(next);
  };

  return (
    <ChartStage variant="fade">
      <View style={{ gap: 10 }}>
        <View
          onLayout={(event) => setMeasuredWidth(event.nativeEvent.layout.width)}
          style={[styles.bar, { height, backgroundColor: colors.rail }]}
        >
          {segments.map((segment) => {
            const item = positive.find((entry) => entry.id === segment.id);
            if (!item) return null;
            return (
              <ShareSegment
                key={segment.id}
                item={item}
                segment={segment}
                selected={activeId === item.id}
                dimmed={activeIdExists && activeId !== item.id}
                height={height}
                onPress={() => select(item.id)}
              />
            );
          })}
        </View>
        {showList ? (
          <View style={styles.list}>
            {positive.map((item) => (
              <ShareListRow
                key={item.id}
                item={item}
                pct={item.value / total}
                selected={activeId === item.id}
                dimmed={activeIdExists && activeId !== item.id}
                formatted={formatValue(item.value)}
                onPress={() => select(item.id)}
              />
            ))}
          </View>
        ) : null}
      </View>
    </ChartStage>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: "relative",
    width: "100%",
    borderRadius: 999,
    overflow: "visible",
  },
  segment: {
    flex: 1,
  },
  list: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: 6,
  },
  listRow: {
    minHeight: 48,
    padding: 6,
    gap: 3,
    borderWidth: 1,
    borderRadius: 8,
  },
  listTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  listLabel: {
    fontSize: 12,
    flex: 1,
  },
  listPct: {
    fontSize: 12,
  },
  listValue: {
    fontSize: 12,
    marginLeft: 14,
    fontVariant: ["tabular-nums"],
  },
});

export { shareBarLayout };
export type { ShareBarInput, ShareBarSegment } from "./share-bar-layout";
