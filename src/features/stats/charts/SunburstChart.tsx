import { useEffect, useMemo, useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { Icon } from "@/components/Icon";
import { ChartStage } from "@/components/motion/chart-stage";
import { fireSelectionHaptic } from "@/lib/haptics";
import { formatCentsWithSymbol } from "@/lib/money";
import { motion, useTheme } from "@/theme";
import { ChartEmpty } from "./ChartEmpty";
import {
  sunburstLayout,
  type SunburstArc,
  type SunburstNode,
} from "./sunburst-layout";

export type SunburstChartProps = {
  items: SunburstNode[];
  size?: number;
  totalLabel?: string;
  formatValue?: (value: number) => string;
  /** 点叶子扇区（或无子项的一级分类）时回调 */
  onPressNode?: (id: string, depth: 0 | 1, parentId?: string) => void;
};

function arcAccessibilityLabel(
  arc: SunburstArc,
  format: (value: number) => string,
): string {
  return `${arc.label} ${format(arc.value)}`;
}

/**
 * 可缩放旭日图（Zoomable Sunburst）：
 * 内圈一级分类、外圈二级分类。点一级扇区平滑放大到其子分类，
 * 一级分类折叠成中心返回按钮；点中心回到总览。
 */
export function SunburstChart({
  items,
  size: sizeProp,
  totalLabel = "合计",
  formatValue = formatCentsWithSymbol,
  onPressNode,
}: SunburstChartProps) {
  const theme = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const size = Math.max(
    160,
    Math.min(sizeProp ?? 236, Math.max(160, windowWidth - 96)),
  );

  useEffect(() => {
    if (
      focusedId &&
      !items.some((node) => node.id === focusedId && (node.children?.length ?? 0) > 0)
    ) {
      setFocusedId(null);
    }
  }, [focusedId, items]);

  const layout = useMemo(
    () => sunburstLayout(items, { size, focusId: focusedId }),
    [focusedId, items, size],
  );

  const zoom = useSharedValue(1);
  useEffect(() => {
    zoom.value = focusedId ? 0.84 : 1.08;
    zoom.value = withSpring(1, motion.spring.gentle);
  }, [focusedId, zoom]);
  const zoomStyle = useAnimatedStyle(() => ({
    transform: [{ scale: zoom.value }],
    opacity: Math.min(1, 0.55 + 0.45 * zoom.value),
  }));

  if (layout.arcs.length === 0) return <ChartEmpty />;

  const focusNode = layout.focus;
  const displayValue = focusNode ? focusNode.value : layout.total;
  const displayLabel = focusNode ? focusNode.label : totalLabel;
  const holeSize = layout.innerRadius * 2;

  const handleArcPress = (arc: SunburstArc) => {
    fireSelectionHaptic();
    if (arc.parentId) {
      onPressNode?.(arc.id, 1, arc.parentId);
      return;
    }
    const parent = items.find((node) => node.id === arc.id);
    if (parent && (parent.children?.length ?? 0) > 0) {
      setFocusedId(arc.id);
      return;
    }
    if (focusedId) {
      // focus 模式下的内圈扇区带 parentId，这里只是防御性兜底
      return;
    }
    onPressNode?.(arc.id, 0);
  };

  const handleBack = () => {
    fireSelectionHaptic();
    setFocusedId(null);
  };

  return (
    <ChartStage variant="scale">
      <View style={{ alignItems: "center", gap: 8 }}>
        <Animated.View style={[{ width: size, height: size }, zoomStyle]}>
          <Svg width={size} height={size}>
            {layout.arcs.map((arc) => (
              <Path
                key={`${arc.depth}-${arc.parentId ?? "root"}-${arc.id}`}
                d={arc.path}
                fill={arc.color}
                stroke={theme.colors.card}
                strokeWidth={1.2}
                onPress={() => handleArcPress(arc)}
                accessible
                accessibilityLabel={arcAccessibilityLabel(arc, formatValue)}
              />
            ))}
          </Svg>
          {focusNode ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`返回 ${focusNode.label}`}
              onPress={handleBack}
              style={[
                styles.center,
                {
                  width: holeSize,
                  height: holeSize,
                  borderRadius: holeSize / 2,
                  left: layout.center.x - holeSize / 2,
                  top: layout.center.y - holeSize / 2,
                },
              ]}
            >
              <View style={styles.backRow}>
                <Icon
                  name="chevron-left"
                  size={12}
                  color={theme.colors.primary}
                />
                <Text
                  numberOfLines={1}
                  style={[styles.centerLabel, { color: theme.colors.text }]}
                >
                  {focusNode.label}
                </Text>
              </View>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                style={[styles.centerValue, { color: theme.colors.text }]}
              >
                {formatValue(focusNode.value)}
              </Text>
              <Text style={[styles.hint, { color: theme.colors.textSecondary }]}>
                点击返回
              </Text>
            </Pressable>
          ) : (
            <View
              pointerEvents="none"
              style={[
                styles.center,
                {
                  width: holeSize,
                  height: holeSize,
                  borderRadius: holeSize / 2,
                  left: layout.center.x - holeSize / 2,
                  top: layout.center.y - holeSize / 2,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                style={[styles.centerLabel, { color: theme.colors.textSecondary }]}
              >
                {displayLabel}
              </Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                style={[styles.centerValue, { color: theme.colors.text }]}
              >
                {formatValue(displayValue)}
              </Text>
            </View>
          )}
        </Animated.View>
        <Text style={[styles.footnote, { color: theme.colors.textSecondary }]}>
          {focusNode
            ? "点中心返回上一级 · 点外圈查看明细"
            : "点内圈放大到子分类 · 点外圈查看明细"}
        </Text>
      </View>
    </ChartStage>
  );
}

const styles = StyleSheet.create({
  center: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
    gap: 2,
  },
  backRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 1,
  },
  centerLabel: {
    fontSize: 11,
    fontWeight: "600",
    textAlign: "center",
  },
  centerValue: {
    fontSize: 13,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
    textAlign: "center",
  },
  hint: {
    fontSize: 8,
  },
  footnote: {
    fontSize: 10,
    textAlign: "center",
  },
});

export { sunburstLayout };
export type {
  SunburstArc,
  SunburstChild,
  SunburstFocus,
  SunburstNode,
} from "./sunburst-layout";
