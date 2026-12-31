import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import { ChartStage } from '@/components/motion/chart-stage';
import { ScalePressable } from '@/components/motion/scale-pressable';
import { fireSelectionHaptic } from '@/lib/haptics';
import { motion, useTheme } from '@/theme';
import { formatCentsWithSymbol, formatCompactYuan } from '@/lib/money';
import { ChartEmpty } from './ChartEmpty';
import { lineAxis } from './line-axis';
import { monotonePath, type Pt } from './smooth-line';

export type MultiSeries = { id: string; name: string; color: string };
export type MultiSeriesPoint = {
  label: string;
  detailLabel?: string;
  /** 与 series 一一对应（分）；隐藏的序列也在数组里，由 hiddenIds 决定画不画 */
  values: number[];
};

export type MultiSeriesLineChartProps = {
  series: MultiSeries[];
  points: MultiSeriesPoint[];
  height?: number;
  /** 被隐藏的序列 id */
  hiddenIds?: readonly string[];
  onToggleSeries?: (id: string) => void;
  /** 拖动/点选周期变化时回调（可用于页面级实时读数） */
  onActivePointChange?: (point: MultiSeriesPoint, index: number) => void;
};

const MARGIN = { top: 12, right: 12, bottom: 26, left: 52 };
const MAX_X_LABELS = 6;
/** 每条序列的错峰间隔（毫秒）与绘制时长 */
const SERIES_STAGGER_MS = 70;
const SERIES_DRAW_MS = motion.base * 3;

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/**
 * 单条序列：折线错峰淡入，数据点随后依次弹入。
 * hook 必须落在子组件里，才能在 map 中逐条调用。
 */
function SeriesLine({
  d,
  color,
  delayMs,
}: {
  d: string;
  color: string;
  delayMs: number;
}) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = 0;
    progress.value = withDelay(
      delayMs,
      withTiming(1, {
        duration: SERIES_DRAW_MS,
        easing: Easing.bezier(...motion.curve.out),
        reduceMotion: ReduceMotion.System,
      }),
    );
  }, [d, delayMs, progress]);

  const pathProps = useAnimatedProps(() => ({
    opacity: progress.value,
  }));

  return (
    <AnimatedPath
      d={d}
      stroke={color}
      strokeWidth={2}
      strokeLinejoin="round"
      strokeLinecap="round"
      fill="none"
      animatedProps={pathProps}
    />
  );
}

function SeriesDot({
  cx,
  cy,
  r,
  fill,
  delayMs,
}: {
  cx: number;
  cy: number;
  r: number;
  fill: string;
  delayMs: number;
}) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = 0;
    progress.value = withDelay(
      delayMs,
      withTiming(1, {
        duration: motion.fast,
        easing: Easing.bezier(...motion.curve.out),
        reduceMotion: ReduceMotion.System,
      }),
    );
  }, [cx, cy, delayMs, progress]);

  const dotProps = useAnimatedProps(() => ({
    r: r * progress.value,
    opacity: progress.value,
  }));

  return <AnimatedCircle cx={cx} cy={cy} fill={fill} animatedProps={dotProps} />;
}

function LegendToggle({
  name,
  color,
  hidden,
  disabled,
  onPress,
}: {
  name: string;
  color: string;
  hidden: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const dim = useSharedValue(hidden ? 1 : 0);
  useEffect(() => {
    dim.value = withSpring(hidden ? 1 : 0, motion.spring.snappy);
  }, [dim, hidden]);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: 1 - 0.6 * dim.value,
    transform: [{ scale: 1 - 0.03 * dim.value }],
  }));

  return (
    <Animated.View style={animatedStyle}>
      <ScalePressable
        accessibilityRole="button"
        accessibilityState={{ selected: !hidden }}
        accessibilityLabel={`${name}${hidden ? ' 已隐藏' : ''}`}
        disabled={disabled}
        onPress={onPress}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}
      >
        <View
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: color,
          }}
        />
        <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{name}</Text>
      </ScalePressable>
    </Animated.View>
  );
}

/**
 * 任意条数序列的折线图（自绘）。
 *
 * 为什么不用图表库：`react-native-gifted-charts` 的 LineChart 只接受
 * `data` / `data2` 两条序列，多序列是它的硬限制。这里用
 * {@link monotonePath}（单调三次 Hermite）直接产出 SVG 路径——
 * 顺带避开了库内 `curved` 在剧烈起伏时把贴近 0 的序列画到负值以下的过冲问题。
 *
 * 交互：横向拖动 / 点按在周期之间连续扫动，竖线 + 各序列 halo 同时读出所有可见序列；
 * 图例可点隐藏，隐藏/显示带弹簧淡出。
 */
export function MultiSeriesLineChart({
  series,
  points,
  height = 200,
  hiddenIds = [],
  onToggleSeries,
  onActivePointChange,
}: MultiSeriesLineChartProps) {
  const { colors } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const activeCallbackRef = useRef(onActivePointChange);
  activeCallbackRef.current = onActivePointChange;

  const visible = useMemo(
    () => series.filter((item) => !hiddenIds.includes(item.id)),
    [series, hiddenIds],
  );

  // 单位统一换成「元」：lineAxis 与 formatCompactYuan 都按元工作
  const axis = useMemo(() => {
    const yuan: number[] = [];
    for (const item of visible) {
      for (const point of points) {
        const value = point.values[series.indexOf(item)];
        if (value != null) yuan.push(value / 100);
      }
    }
    return lineAxis(yuan.length > 0 ? yuan : [0]);
  }, [points, series, visible]);

  const index = Math.min(
    Math.max(selectedIndex ?? points.length - 1, 0),
    Math.max(points.length - 1, 0),
  );
  const indexRef = useRef(index);
  indexRef.current = index;

  const activePointKey = points.length > 0
    ? `${index}:${points[index]!.label}:${points[index]!.values.join(',')}`
    : '';
  useEffect(() => {
    if (points.length > 0) {
      activeCallbackRef.current?.(points[index]!, index);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePointKey]);

  if (points.length === 0 || series.length === 0) return <ChartEmpty />;

  const containerWidth = measuredWidth ?? windowWidth - 64;
  const innerW = Math.max(1, containerWidth - MARGIN.left - MARGIN.right);
  const innerH = Math.max(1, height - MARGIN.top - MARGIN.bottom);
  const span = Math.max(1e-6, axis.maxValue - axis.yAxisOffset);
  const yFor = (yuan: number) =>
    innerH - ((yuan - axis.yAxisOffset) / span) * innerH;
  const xFor = (at: number) =>
    points.length <= 1 ? innerW / 2 : (at * innerW) / (points.length - 1);

  const labelIndexes = new Set(
    Array.from({ length: Math.min(points.length, MAX_X_LABELS) }, (_, at) =>
      Math.min(
        points.length - 1,
        Math.round(
          (at * (points.length - 1)) /
            Math.max(1, Math.min(points.length, MAX_X_LABELS) - 1),
        ),
      ),
    ),
  );

  const gridValues = Array.from(
    { length: axis.noOfSections + 1 },
    (_, at) => axis.yAxisOffset + at * axis.stepValue,
  );

  const selected = points[index]!;

  const selectFromX = (locationX: number) => {
    if (points.length <= 1) return;
    const ratio = (locationX - MARGIN.left) / innerW;
    const at = Math.round(ratio * (points.length - 1));
    const next = Math.min(Math.max(at, 0), points.length - 1);
    if (next !== indexRef.current) {
      fireSelectionHaptic();
      indexRef.current = next;
    }
    setSelectedIndex(next);
  };

  const scrubPan = Gesture.Pan()
    .enabled(points.length > 1)
    .activeOffsetX([-8, 8])
    .failOffsetY([-10, 10])
    .onStart((event) => {
      scheduleOnRN(selectFromX, event.x);
    })
    .onUpdate((event) => {
      scheduleOnRN(selectFromX, event.x);
    });
  const scrubTap = Gesture.Tap()
    .enabled(points.length > 1)
    .onEnd((event, success) => {
      if (success) scheduleOnRN(selectFromX, event.x);
    });
  const scrubGesture = Gesture.Exclusive(scrubPan, scrubTap);

  const stepPoint = (delta: number) => {
    const next = Math.min(points.length - 1, Math.max(0, index + delta));
    if (next !== index) {
      fireSelectionHaptic();
      setSelectedIndex(next);
    }
  };

  return (
    <ChartStage variant="rise">
      <View onLayout={(event) => setMeasuredWidth(event.nativeEvent.layout.width)}>
        <GestureDetector gesture={scrubGesture}>
          <View
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={`分类趋势，共 ${visible.length} 条序列，${points.length} 个周期`}
            accessibilityValue={{ text: selected.detailLabel ?? selected.label }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(event) => {
              if (event.nativeEvent.actionName === 'increment') stepPoint(1);
              if (event.nativeEvent.actionName === 'decrement') stepPoint(-1);
            }}
          >
            <Svg width={containerWidth} height={height}>
              <Line
                x1={MARGIN.left}
                x2={MARGIN.left + innerW}
                y1={MARGIN.top}
                y2={MARGIN.top + innerH}
                stroke="transparent"
              />
              {/* 网格与 Y 轴刻度 */}
              {gridValues.map((value) => {
                const y = MARGIN.top + yFor(value);
                return (
                  <Line
                    key={`grid-${value}`}
                    x1={MARGIN.left}
                    x2={MARGIN.left + innerW}
                    y1={y}
                    y2={y}
                    stroke={colors.border}
                    strokeDasharray="4 4"
                  />
                );
              })}
              {gridValues.map((value) => (
                <SvgText
                  key={`ylabel-${value}`}
                  x={MARGIN.left - 8}
                  y={MARGIN.top + yFor(value) + 3.5}
                  fontSize={10}
                  fill={colors.textSecondary}
                  textAnchor="end"
                >
                  {formatCompactYuan(value)}
                </SvgText>
              ))}

              {/* 选中竖线（十字准线） */}
              {points.length > 1 && (
                <Line
                  x1={MARGIN.left + xFor(index)}
                  x2={MARGIN.left + xFor(index)}
                  y1={MARGIN.top - 2}
                  y2={MARGIN.top + innerH}
                  stroke={colors.textSecondary}
                  strokeOpacity={0.45}
                  strokeDasharray="4 4"
                />
              )}

              {/* 每个序列 */}
              {visible.map((item, visibleIndex) => {
                const seriesIndex = series.indexOf(item);
                const pts: Pt[] = points.map((point, at) => ({
                  x: MARGIN.left + xFor(at),
                  y: MARGIN.top + yFor((point.values[seriesIndex] ?? 0) / 100),
                }));
                return (
                  <SeriesLine
                    key={`line-${item.id}`}
                    d={pts.length >= 2 ? monotonePath(pts) : ''}
                    color={item.color}
                    delayMs={visibleIndex * SERIES_STAGGER_MS}
                  />
                );
              })}

              {/* 数据点：周期少时逐点画，多了只画选中点；选中点加 halo */}
              {visible.map((item, visibleIndex) => {
                const seriesIndex = series.indexOf(item);
                const showAll = points.length <= 12;
                return points.map((point, at) => {
                  if (!showAll && at !== index) return null;
                  const cx = MARGIN.left + xFor(at);
                  const cy = MARGIN.top + yFor((point.values[seriesIndex] ?? 0) / 100);
                  return (
                    <Fragment key={`dot-${item.id}-${at}`}>
                      {at === index ? (
                        <Circle
                          cx={cx}
                          cy={cy}
                          r={6.5}
                          fill="none"
                          stroke={item.color}
                          strokeOpacity={0.32}
                          strokeWidth={1.5}
                        />
                      ) : null}
                      <SeriesDot
                        cx={cx}
                        cy={cy}
                        r={at === index ? 3.8 : 2.5}
                        fill={item.color}
                        delayMs={
                          visibleIndex * SERIES_STAGGER_MS +
                          SERIES_DRAW_MS * 0.6 +
                          at * 25
                        }
                      />
                    </Fragment>
                  );
                });
              })}

              {/* X 轴标签 */}
              {points.map((point, at) =>
                labelIndexes.has(at) ? (
                  <SvgText
                    key={`xlabel-${at}`}
                    x={MARGIN.left + xFor(at)}
                    y={height - 8}
                    fontSize={10}
                    fill={colors.textSecondary}
                    textAnchor="middle"
                  >
                    {point.label}
                  </SvgText>
                ) : null,
              )}
            </Svg>
          </View>
        </GestureDetector>

        {/* 选中点读数 */}
        <View style={{ paddingTop: 8, gap: 3 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
            {selected.detailLabel ?? selected.label}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {visible.map((item) => {
              const seriesIndex = series.indexOf(item);
              return (
                <Text
                  key={`read-${item.id}`}
                  style={{ color: item.color, fontSize: 12 }}
                >
                  {`${item.name} ${formatCentsWithSymbol(selected.values[seriesIndex] ?? 0)}`}
                </Text>
              );
            })}
          </View>
        </View>

        {/* 图例（可点隐藏，弹簧淡出） */}
        <View style={styles.legend}>
          {series.map((item) => {
            const hidden = hiddenIds.includes(item.id);
            return (
              <LegendToggle
                key={`legend-${item.id}`}
                name={item.name}
                color={item.color}
                hidden={hidden}
                disabled={!onToggleSeries || series.length <= 1}
                onPress={() => onToggleSeries?.(item.id)}
              />
            );
          })}
        </View>
      </View>
    </ChartStage>
  );
}

const styles = StyleSheet.create({
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    paddingTop: 10,
  },
});
