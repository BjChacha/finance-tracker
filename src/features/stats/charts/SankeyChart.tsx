import { useEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedProps,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import Svg, { G, Path, Rect } from 'react-native-svg';
import { ChartStage } from '@/components/motion/chart-stage';
import { fireSelectionHaptic } from '@/lib/haptics';
import { motion, useTheme } from '@/theme';
import { formatCentsWithSymbol } from '@/lib/money';
import { ChartEmpty } from './ChartEmpty';
import {
  ribbonIdFor,
  sankeyLayout,
  traceSankeyFlow,
  type SankeyTraceSelection,
} from './sankey-layout';
import { OTHER_NODE_ID, type MoneyFlow } from '../sankey-model';

export type SankeyChartProps = { flow: MoneyFlow; height?: number };

/** 左右各留出的标签栏宽度：名称画在节点外侧 */
const LABEL_WIDTH = 78;
const NODE_WIDTH = 10;
const MAX_LABEL_CHARS = 6;
const LABEL_FONT_SIZE = 10;
/** 标签行高的一半，用于把标签垂直居中到节点上 */
const LABEL_HALF_LINE = 8;
/** 每条缎带/节点的错峰间隔（毫秒） */
const STAGGER_MS = 45;
const MAX_STAGGER_MS = 280;

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedRect = Animated.createAnimatedComponent(Rect);

function truncate(name: string, max = MAX_LABEL_CHARS): string {
  const chars = Array.from(name);
  return chars.length <= max ? name : `${chars.slice(0, max).join('')}…`;
}

function useStaggeredEnter(index: number) {
  const enter = useSharedValue(0);
  useEffect(() => {
    enter.value = 0;
    enter.value = withDelay(
      Math.min(index * STAGGER_MS, MAX_STAGGER_MS),
      withTiming(1, {
        duration: motion.base,
        reduceMotion: ReduceMotion.System,
      }),
    );
  }, [index, enter]);
  return enter;
}

function RibbonPath({
  d,
  fill,
  baseOpacity,
  index,
  active,
  dimmed,
  onPress,
  accessibilityLabel,
}: {
  d: string;
  fill: string;
  baseOpacity: number;
  index: number;
  active: boolean;
  dimmed: boolean;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const enter = useStaggeredEnter(index);
  const emphasis = useSharedValue(baseOpacity);

  useEffect(() => {
    const target = active ? Math.min(0.62, baseOpacity * 2) : dimmed ? 0.05 : baseOpacity;
    emphasis.value = withTiming(target, {
      duration: motion.fast,
      reduceMotion: ReduceMotion.System,
    });
  }, [active, baseOpacity, dimmed, emphasis]);

  const animatedProps = useAnimatedProps(() => ({
    fillOpacity: enter.value * emphasis.value,
  }));

  return (
    <AnimatedPath
      d={d}
      fill={fill}
      fillOpacity={baseOpacity}
      animatedProps={animatedProps}
      onPress={onPress}
      accessible
      accessibilityLabel={accessibilityLabel}
    />
  );
}

function NodeRect({
  x,
  y,
  width,
  height,
  fill,
  index,
  dimmed,
  onPress,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
  index: number;
  dimmed: boolean;
  onPress: () => void;
}) {
  const enter = useStaggeredEnter(index);
  const emphasis = useSharedValue(1);

  useEffect(() => {
    emphasis.value = withTiming(dimmed ? 0.24 : 1, {
      duration: motion.fast,
      reduceMotion: ReduceMotion.System,
    });
  }, [dimmed, emphasis]);

  const animatedProps = useAnimatedProps(() => ({
    opacity: enter.value * emphasis.value,
  }));

  return (
    <AnimatedRect
      x={x}
      y={y}
      width={width}
      height={height}
      rx={2}
      fill={fill}
      onPress={onPress}
      animatedProps={animatedProps}
    />
  );
}

/**
 * 资金流向桑基图。
 *
 * 缎带与节点条用 react-native-svg 画；**标签用 RN `<Text>` 叠加**而不是
 * SVG 文本：读屏能读到节点名、跟随系统字号缩放，也便于测试断言。
 * 几何计算全在 sankey-layout.ts。
 *
 * 交互：点节点或缎带追踪连通流向（上下游节点 + 缎带高亮、无关项淡出），
 * 顶部/底部追踪徽标给出连通合计。
 */
export function SankeyChart({ flow, height = 240 }: SankeyChartProps) {
  const { colors } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const [selection, setSelection] = useState<SankeyTraceSelection>(null);

  useEffect(() => {
    setSelection(null);
  }, [flow]);

  if (flow.total <= 0) return <ChartEmpty />;

  const containerWidth = Math.max(200, measuredWidth ?? windowWidth - 96);
  const layoutWidth = Math.max(1, containerWidth - LABEL_WIDTH * 2);
  const { nodes, ribbons } = sankeyLayout(
    { left: flow.left, right: flow.right, links: flow.links },
    layoutWidth,
    height,
    { nodeWidth: NODE_WIDTH, nodeGap: 8, paddingY: 10 },
  );
  const trace = traceSankeyFlow(flow, selection);
  const traceActive = selection != null && trace.ribbonIds.size > 0;

  const labelFor = (id: string, name: string, side: 'left' | 'right') => {
    if (id !== OTHER_NODE_ID) return truncate(name);
    const count = side === 'left' ? flow.truncatedLeft : flow.truncatedRight;
    return count > 0 ? `其他 ${count} 项` : '其他';
  };

  const nodeName = (side: 'left' | 'right', id: string) => {
    const node = (side === 'left' ? flow.left : flow.right).find(
      (item) => item.id === id,
    );
    return node?.name ?? id;
  };

  const traceLabel = (() => {
    if (!selection) return '';
    if (selection.kind === 'node') {
      return nodeName(selection.side, selection.id);
    }
    const link = flow.links.find(
      (item) => ribbonIdFor(item.source, item.target) === selection.id,
    );
    if (!link) return '';
    return `${nodeName('left', link.source)} → ${nodeName('right', link.target)}`;
  })();

  const toggleNode = (side: 'left' | 'right', id: string) => {
    fireSelectionHaptic();
    setSelection((current) =>
      current?.kind === 'node' && current.side === side && current.id === id
        ? null
        : { kind: 'node', side, id },
    );
  };

  const toggleRibbon = (id: string) => {
    fireSelectionHaptic();
    setSelection((current) =>
      current?.kind === 'ribbon' && current.id === id
        ? null
        : { kind: 'ribbon', id },
    );
  };

  const labelPosition = (top: number, side: 'left' | 'right') => ({
    position: 'absolute' as const,
    top,
    ...(side === 'left'
      ? { left: 0, width: LABEL_WIDTH - 8, alignItems: 'flex-end' as const }
      : {
          left: LABEL_WIDTH + layoutWidth + 8,
          width: LABEL_WIDTH - 8,
          alignItems: 'flex-start' as const,
        }),
  });

  return (
    <ChartStage variant="fade">
      <View onLayout={(event) => setMeasuredWidth(event.nativeEvent.layout.width)}>
        <View style={{ position: 'relative', height }}>
          {/* 图形整体作为一个可读元素；标签留在它外面，读屏可以逐个念出节点名 */}
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={`资金流向：${flow.left.length} 个账户 → ${flow.right.length} 个分类，合计 ${formatCentsWithSymbol(flow.total)}`}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
          >
            <Svg width={containerWidth} height={height}>
              <G x={LABEL_WIDTH}>
                {ribbons.map((ribbon, index) => {
                  const active = traceActive && trace.ribbonIds.has(ribbon.id);
                  const dimmed = traceActive && !active;
                  return (
                    <RibbonPath
                      key={ribbon.id}
                      d={ribbon.path}
                      fill={ribbon.color}
                      baseOpacity={ribbon.opacity}
                      index={index}
                      active={active}
                      dimmed={dimmed}
                      onPress={() => toggleRibbon(ribbon.id)}
                      accessibilityLabel={`流向 ${formatCentsWithSymbol(ribbon.value)}`}
                    />
                  );
                })}
                {nodes.map((node, index) => {
                  const nodeKey = `${node.side}:${node.id}`;
                  const dimmed = traceActive && !trace.nodeKeys.has(nodeKey);
                  return (
                    <NodeRect
                      key={nodeKey}
                      x={node.x}
                      y={node.y}
                      width={node.width}
                      height={node.height}
                      fill={node.color}
                      index={index}
                      dimmed={dimmed}
                      onPress={() => toggleNode(node.side, node.id)}
                    />
                  );
                })}
              </G>
            </Svg>
          </View>
          {nodes.map((node) => {
            // 节点太矮放不下文字，宁可不画也不要压到相邻节点
            if (node.height < 7) return null;
            const nodeKey = `${node.side}:${node.id}`;
            const active = traceActive && trace.nodeKeys.has(nodeKey);
            const dimmed = traceActive && !active;
            const label = labelFor(node.id, node.name, node.side);
            return (
              <Pressable
                key={`label-${nodeKey}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${label} ${formatCentsWithSymbol(node.value)}`}
                onPress={() => toggleNode(node.side, node.id)}
                hitSlop={{ top: 4, bottom: 4 }}
                style={[
                  labelPosition(node.y + node.height / 2 - LABEL_HALF_LINE, node.side),
                  { opacity: dimmed ? 0.35 : 1 },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    fontSize: LABEL_FONT_SIZE,
                    color: active ? colors.text : colors.textSecondary,
                    fontWeight: active ? '600' : '400',
                    textAlign: node.side === 'left' ? 'right' : 'left',
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {traceActive ? (
          <View
            accessibilityLiveRegion="polite"
            style={[
              styles.badge,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[styles.badgeLabel, { color: colors.textSecondary }]}
            >
              已追踪 · {traceLabel}
            </Text>
            <Text style={[styles.badgeValue, { color: colors.text }]}>
              {formatCentsWithSymbol(trace.total)}
            </Text>
          </View>
        ) : null}
        <Text style={{ color: colors.textSecondary, fontSize: 10, marginTop: 6 }}>
          {`宽度表示金额 · 左：账户 ${flow.left.length} 个，右：分类 ${flow.right.length} 个 · 合计 ${formatCentsWithSymbol(flow.total)} · 点击节点或缎带追踪流向`}
        </Text>
      </View>
    </ChartStage>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: "absolute",
    top: 4,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    zIndex: 5,
  },
  badgeLabel: {
    fontSize: 10,
    maxWidth: 150,
  },
  badgeValue: {
    fontSize: 11,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
});
