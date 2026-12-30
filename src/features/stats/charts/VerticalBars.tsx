import { useEffect, useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import Animated, {
  FadeIn,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
} from "react-native-reanimated";
import { ChartStage } from "@/components/motion/chart-stage";
import { fireSelectionHaptic } from "@/lib/haptics";
import {
  formatCentsWithSymbol,
  formatCompactYuan,
} from "@/lib/money";
import { motion, useTheme } from "@/theme";
import {
  verticalBarLayout,
  type VerticalBarRect,
} from "./bar-chart-layout";

export type VerticalBarsSeries = {
  key: string;
  label: string;
  color: string;
};

export type VerticalBarsGroup = {
  label: string;
  /** 与 series 顺序一致（分） */
  values: number[];
};

export type VerticalBarsProps = {
  groups: VerticalBarsGroup[];
  series: VerticalBarsSeries[];
  height?: number;
  reference?: { value: number; label?: string };
  /** 最后一组是进行中周期：降透明提示未走完 */
  dimLast?: boolean;
  formatValue?: (value: number) => string;
};

const DEFAULT_HEIGHT = 200;
const AXIS_LABEL_WIDTH = 48;

function BarColumn({
  bar,
  color,
  selected,
  dimmed,
  dimLast,
  delay,
  onPress,
  accessibilityLabel,
}: {
  bar: VerticalBarRect;
  color: string;
  selected: boolean;
  dimmed: boolean;
  dimLast: boolean;
  delay: number;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const height = useSharedValue(0);
  const focus = useSharedValue(selected ? 1 : 0);
  const dim = useSharedValue(dimmed ? 1 : 0);

  useEffect(() => {
    height.value = withDelay(
      delay,
      withSpring(bar.height, motion.spring.gentle),
    );
  }, [bar.height, delay, height]);

  useEffect(() => {
    focus.value = withSpring(selected ? 1 : 0, motion.spring.snappy);
    dim.value = withSpring(dimmed ? 1 : 0, motion.spring.snappy);
  }, [dim, dimmed, focus, selected]);

  const barStyle = useAnimatedStyle(() => ({
    height: height.value,
    opacity: (dimLast ? 0.45 : 1) * (1 - 0.68 * dim.value),
    transform: [{ scaleX: 1 + 0.16 * focus.value }],
    backgroundColor: color,
  }));

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={{
        position: "absolute",
        left: bar.x,
        top: bar.y + bar.height - Math.max(bar.height, 16),
        width: bar.width,
        height: Math.max(bar.height, 16),
        zIndex: selected ? 2 : 1,
      }}
    >
      <Animated.View
        style={[
          styles.bar,
          { position: "absolute", left: 0, right: 0, bottom: 0 },
          barStyle,
        ]}
      />
    </Pressable>
  );
}

/**
 * 自绘竖向柱状图（分组对比 / 星期分布共用）：
 * 阻尼弹簧长高、点柱聚焦（兄弟姐妹变暗）、浮动读数胶囊、可选参考线。
 */
export function VerticalBars({
  groups,
  series,
  height = DEFAULT_HEIGHT,
  reference,
  dimLast = false,
  formatValue = formatCentsWithSymbol,
}: VerticalBarsProps) {
  const theme = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [selectedGroup, setSelectedGroup] = useState<number | null>(null);
  const width = measuredWidth > 0 ? measuredWidth : Math.max(180, windowWidth - 64);
  const layout = verticalBarLayout(groups, {
    width,
    height,
    axisLabelWidth: AXIS_LABEL_WIDTH,
    reference: reference?.value,
  });

  useEffect(() => {
    if (selectedGroup != null && selectedGroup >= groups.length) {
      setSelectedGroup(null);
    }
  }, [groups.length, selectedGroup]);

  const activeGroup =
    selectedGroup != null && selectedGroup < groups.length
      ? groups[selectedGroup]!
      : null;

  const selectGroup = (index: number) => {
    fireSelectionHaptic();
    setSelectedGroup((current) => (current === index ? null : index));
  };

  const pillBars =
    selectedGroup != null
      ? layout.bars.filter((bar) => bar.groupIndex === selectedGroup)
      : [];
  const pillTop = Math.max(
    0,
    Math.min(...pillBars.map((bar) => bar.y), height - 52) - 42,
  );
  const pillCenter = layout.groups[selectedGroup ?? 0]?.centerX ?? width / 2;
  const pillLeft = Math.max(4, Math.min(width - 172, pillCenter - 84));

  return (
    <ChartStage variant="rise">
      <View style={{ width: "100%" }}>
        <View
          onLayout={(event) => setMeasuredWidth(event.nativeEvent.layout.width)}
          style={{ width: "100%", height, position: "relative" }}
        >
          {layout.ticks.map((tick) => (
            <View
              key={`grid-${tick.value}`}
              pointerEvents="none"
              style={{
                position: "absolute",
                left: layout.plot.left,
                width: layout.plot.width,
                top: tick.y,
                height: StyleSheet.hairlineWidth,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: theme.colors.border,
                borderStyle: "dashed",
              }}
            />
          ))}
          {layout.ticks.map((tick) => (
            <Text
              key={`ylabel-${tick.value}`}
              allowFontScaling={false}
              numberOfLines={1}
              style={[
                styles.yLabel,
                {
                  top: tick.y - 6,
                  width: AXIS_LABEL_WIDTH - 8,
                  color: theme.colors.textSecondary,
                },
              ]}
            >
              {formatCompactYuan(tick.value)}
            </Text>
          ))}
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: layout.plot.left,
              width: layout.plot.width,
              top: layout.plot.top + layout.plot.height,
              height: 1,
              backgroundColor: theme.colors.border,
            }}
          />
          {reference && layout.referenceY != null ? (
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                left: layout.plot.left,
                width: layout.plot.width,
                top: layout.referenceY,
                flexDirection: "row",
                alignItems: "center",
                zIndex: 3,
              }}
            >
              <View
                style={{
                  flex: 1,
                  height: 1.5,
                  backgroundColor: theme.colors.textSecondary,
                  opacity: 0.65,
                }}
              />
              {reference.label ? (
                <Text
                  allowFontScaling={false}
                  style={[
                    styles.referenceLabel,
                    {
                      color: theme.colors.textSecondary,
                      backgroundColor: theme.colors.card,
                    },
                  ]}
                >
                  {reference.label}
                </Text>
              ) : null}
            </View>
          ) : null}

          {layout.bars.map((bar) => {
            const group = groups[bar.groupIndex];
            const seriesMeta = series[bar.seriesIndex];
            if (!group || !seriesMeta) return null;
            const groupSelected = selectedGroup === bar.groupIndex;
            const groupDimmed =
              selectedGroup != null && selectedGroup !== bar.groupIndex;
            return (
              <BarColumn
                key={bar.key}
                bar={bar}
                color={seriesMeta.color}
                selected={groupSelected}
                dimmed={groupDimmed}
                dimLast={dimLast && bar.groupIndex === groups.length - 1}
                delay={
                  bar.groupIndex * 45 +
                  bar.seriesIndex * 25
                }
                onPress={() => selectGroup(bar.groupIndex)}
                accessibilityLabel={`${group.label}${seriesMeta.label ? ` ${seriesMeta.label}` : ''} ${formatValue(bar.value)}`}
              />
            );
          })}

          {layout.groups.map((group) => (
            <Text
              key={`xlabel-${group.index}`}
              allowFontScaling={false}
              numberOfLines={1}
              style={[
                styles.xLabel,
                {
                  left: group.left,
                  width: group.right - group.left,
                  top: height - 18,
                  color: theme.colors.textSecondary,
                },
              ]}
            >
              {group.label}
            </Text>
          ))}

          {activeGroup ? (
            <Animated.View
              key={`pill-${selectedGroup}`}
              entering={FadeIn.duration(motion.fast).reduceMotion(
                ReduceMotion.System,
              )}
              pointerEvents="none"
              accessibilityLiveRegion="polite"
              style={[
                styles.pill,
                {
                  left: pillLeft,
                  top: pillTop,
                  backgroundColor: theme.colors.card,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                style={[styles.pillLabel, { color: theme.colors.text }]}
              >
                {activeGroup.label}
              </Text>
              {series.map((meta, seriesIndex) => (
                <View
                  key={`pill-${meta.key}`}
                  style={styles.pillRow}
                >
                  <View
                    style={[
                      styles.pillDot,
                      { backgroundColor: meta.color },
                    ]}
                  />
                  <Text
                    style={[
                      styles.pillSeries,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    {meta.label}
                  </Text>
                  <Text
                    style={[
                      styles.pillValue,
                      { color: theme.colors.text },
                    ]}
                  >
                    {formatValue(activeGroup.values[seriesIndex] ?? 0)}
                  </Text>
                </View>
              ))}
            </Animated.View>
          ) : null}
        </View>
      </View>
    </ChartStage>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
  },
  yLabel: {
    position: "absolute",
    left: 0,
    fontSize: 10,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },
  xLabel: {
    position: "absolute",
    fontSize: 10,
    textAlign: "center",
  },
  referenceLabel: {
    fontSize: 9,
    paddingHorizontal: 4,
    marginLeft: -4,
  },
  pill: {
    position: "absolute",
    zIndex: 4,
    minWidth: 150,
    maxWidth: 200,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 3,
    boxShadow: "0 6px 18px rgba(0, 0, 0, 0.18)",
  },
  pillLabel: {
    fontSize: 11,
    fontWeight: "600",
  },
  pillRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  pillDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  pillSeries: {
    fontSize: 10,
    flex: 1,
  },
  pillValue: {
    fontSize: 10,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
});
