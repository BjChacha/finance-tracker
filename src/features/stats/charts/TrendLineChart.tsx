import { useEffect, useRef, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { LineChart } from 'react-native-gifted-charts';
import { ChartStage } from '@/components/motion/chart-stage';
import { useChartDrawAnimation } from '@/components/motion/use-chart-draw-animation';
import { fireSelectionHaptic } from '@/lib/haptics';
import { motion, useTheme } from '@/theme';
import { formatCompactYuan, formatCentsWithSymbol } from '@/lib/money';
import { ChartEmpty } from './ChartEmpty';
import { dashboardChartLayout } from './chart-layout';
import { lineAxis } from './line-axis';
import {
  sampleToPointIndex,
  SMOOTH_SAMPLES_PER_SEGMENT,
  smoothSamples,
} from './smooth-line';
import { dashboardText as copy } from '@/features/dashboard/labels';

export type LinePoint = {
  label: string;
  detailLabel?: string;
  secondaryDetailLabel?: string;
  /** 主序列（分） */
  primary: number;
  /** 次序列（分），可选 */
  secondary?: number;
};

export type TrendLineChartProps = {
  points: LinePoint[];
  primaryColor: string;
  primaryLabel: string;
  secondaryColor?: string;
  secondaryLabel?: string;
  height?: number;
  curved?: boolean;
  compact?: boolean;
  secondaryDashed?: boolean;
  fillPrimary?: boolean;
  /** 选择点变化（点按/拖动/默认末点）时回调，供页面头部实时读数 */
  onActivePointChange?: (point: LinePoint, index: number) => void;
  /** 隐藏图表下方的默认读数区（自行渲染实时头部时使用） */
  hideReadout?: boolean;
  /** 幽灵曲线：上一周期阴影对照（与 points 对齐，单位分） */
  ghost?: { values: number[]; color?: string };
};

export function TrendLineChart({
  points,
  primaryColor,
  primaryLabel,
  secondaryColor,
  secondaryLabel,
  height,
  curved = true,
  compact,
  secondaryDashed = false,
  fillPrimary = false,
  onActivePointChange,
  hideReadout = false,
  ghost,
}: TrendLineChartProps) {
  const theme = useTheme();
  const drawAnimation = useChartDrawAnimation();
  const { width: windowW } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const signature = `${primaryLabel}:${JSON.stringify(points)}`;
  const [selection, setSelection] = useState<{
    signature: string;
    index: number;
  } | null>(null);
  const activeCallbackRef = useRef(onActivePointChange);
  activeCallbackRef.current = onActivePointChange;
  const transition = useSharedValue(1);
  const previousSignatureRef = useRef(signature);
  const transitionStyle = useAnimatedStyle(() => ({
    opacity: 0.45 + 0.55 * transition.value,
    transform: [{ translateY: (1 - transition.value) * 3 }],
  }));

  const selectedIndex =
    points.length === 0
      ? 0
      : selection?.signature === signature
        ? Math.min(Math.max(selection.index, 0), points.length - 1)
        : points.length - 1;
  const selected = points[selectedIndex];
  const currentIndexRef = useRef(selectedIndex);
  currentIndexRef.current = selectedIndex;

  useEffect(() => {
    if (previousSignatureRef.current === signature) return;
    previousSignatureRef.current = signature;
    transition.value = 0;
    transition.value = withTiming(1, {
      duration: motion.base * 1.5,
      easing: Easing.bezier(...motion.curve.out),
      reduceMotion: ReduceMotion.System,
    });
  }, [signature, transition]);

  useEffect(() => {
    const point = points[selectedIndex];
    if (point) activeCallbackRef.current?.(point, selectedIndex);
    // signature 已覆盖数据/周期变化；避免 inline points 数组引发的无谓回调
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIndex, signature]);

  if (points.length === 0) return <ChartEmpty />;
  const activeSelected = selected ?? points[selectedIndex] ?? points[0]!;

  const axisStyle = { color: theme.colors.textSecondary, fontSize: 10 };

  // 纵轴贴合数据范围（元）：双序列的 min/max。当最小值占最大值比例较大
  // （典型如净资产累计线，值都很大且彼此接近）时用 yAxisOffset 抬下限，
  // 折线充满图表高度；否则维持 0 锚（收支趋势按日补零 → min=0）。
  const vals: number[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const p = points[index]!;
    vals.push(p.primary / 100);
    if (p.secondary != null) vals.push(p.secondary / 100);
    if (ghost) vals.push((ghost.values[index] ?? 0) / 100);
  }
  if (fillPrimary) vals.push(0);
  const hasSecondary = points.some((p) => p.secondary !== undefined);
  // 平滑走自算的单调三次插值：重采样成密集折线后交给库只画折线。
  // 库内 `curved`（Catmull-Rom 三次贝塞尔）会过冲，把贴近 0 的序列画到负值以下。
  const seriesCount = curved ? SMOOTH_SAMPLES_PER_SEGMENT : 1;
  const primaryDense = smoothSamples(
    points.map((p) => p.primary / 100),
    seriesCount,
  );
  const secondaryDense = hasSecondary
    ? smoothSamples(
        points.map((p) => (p.secondary ?? 0) / 100),
        seriesCount,
      )
    : null;
  const ghostDense = ghost
    ? smoothSamples(
        points.map((_, index) => (ghost.values[index] ?? 0) / 100),
        seriesCount,
      )
    : null;
  // 少于 3 个点（或 curved=false）时不重采样，此时每个下标都是原始点
  const factor = primaryDense.length === points.length ? 1 : seriesCount;
  // Keep a conservative 64px horizontal inset that fits both dashboard and asset cards.
  const yAxisLabelWidth = compact ? 0 : 48;
  const sideSpacing = 20;
  const containerWidth = measuredWidth ?? windowW - 64;
  const plotWidth = containerWidth - yAxisLabelWidth;
  // Every history bucket must fit, including the latest balance, on first render.
  const spacing = (plotWidth - sideSpacing * 2) / Math.max(primaryDense.length, 1);
  const pointSpacing = spacing * factor;
  const labelCount = Math.min(points.length, 6);
  const labelIndexes = new Set(
    Array.from({ length: labelCount }, (_, index) =>
      labelCount === 1
        ? 0
        : Math.round((index * (points.length - 1)) / (labelCount - 1)),
    ),
  );
  const axis = lineAxis(vals);
  const hasNegative = axis.noOfSectionsBelowXAxis > 0;
  const totalHeight = height ?? 200;
  // The chart library adds the negative area below its configured positive height.
  const positiveHeight =
    (totalHeight * axis.noOfSections) /
    (axis.noOfSections + axis.noOfSectionsBelowXAxis);
  const xAxisLabelWidth = 38;
  const labelPositions = [...labelIndexes].sort((a, b) => a - b);
  const data = primaryDense.map((value, index) => {
    const pointIndex = index / factor;
    const isRealPoint = Number.isInteger(pointIndex);
    const point = points[pointIndex] ?? points[points.length - 1]!;
    const showLabel =
      !compact && isRealPoint && labelIndexes.has(pointIndex);
    return {
      value,
      source: point,
      label: '',
      labelComponent: showLabel
        ? hasNegative
          ? () => null
          : () => (
              <Text
                allowFontScaling={false}
                numberOfLines={1}
                style={[
                  axisStyle,
                  styles.xAxisLabel,
                  {
                    marginLeft: (pointSpacing - xAxisLabelWidth) / 2,
                    width: xAxisLabelWidth,
                  },
                ]}
              >
                {point.label}
              </Text>
            )
        : undefined,
    };
  });
  const data2 = secondaryDense
    ? secondaryDense.map((value, index) => ({
        value,
        source: points[sampleToPointIndex(index, points.length, factor)]!,
      }))
    : undefined;
  const data3 = ghostDense ? ghostDense.map((value) => ({ value })) : undefined;

  const selectIndex = (next: number, haptic = true) => {
    const clamped = Math.min(points.length - 1, Math.max(0, next));
    if (clamped !== currentIndexRef.current) {
      currentIndexRef.current = clamped;
      if (haptic) fireSelectionHaptic();
    }
    setSelection({ signature, index: clamped });
  };

  const scrubToX = (x: number) => {
    if (points.length <= 1) return;
    const ratio =
      (x - yAxisLabelWidth - sideSpacing) / Math.max(1e-6, pointSpacing);
    selectIndex(Math.round(ratio));
  };

  const scrubPan = Gesture.Pan()
    .enabled(!compact && points.length > 1)
    .activeOffsetX([-8, 8])
    .failOffsetY([-10, 10])
    .onStart((event) => {
      scheduleOnRN(scrubToX, event.x);
    })
    .onUpdate((event) => {
      scheduleOnRN(scrubToX, event.x);
    });
  const scrubTap = Gesture.Tap()
    .enabled(!compact && points.length > 1)
    .onEnd((event, success) => {
      if (success) scheduleOnRN(scrubToX, event.x);
    });
  const scrubGesture = Gesture.Exclusive(scrubPan, scrubTap);

  const stepPoint = (delta: number) => {
    selectIndex(selectedIndex + delta);
  };

  return (
    <ChartStage variant="rise">
      <Animated.View
        onLayout={(event) => setMeasuredWidth(event.nativeEvent.layout.width)}
        style={transitionStyle}
      >
        {!compact && (
          <View style={styles.legend}>
            <View style={[styles.dot, { backgroundColor: primaryColor }]} />
            <Text
              style={[styles.legendText, { color: theme.colors.textSecondary }]}
            >
              {primaryLabel}
            </Text>
            {hasSecondary && secondaryColor && secondaryLabel ? (
              <>
                <View
                  style={
                    secondaryDashed
                      ? {
                          width: 18,
                          borderTopWidth: 2,
                          borderColor: secondaryColor,
                          borderStyle: 'dashed',
                          marginLeft: 8,
                        }
                      : [styles.dot, { backgroundColor: secondaryColor }]
                  }
                />
                <Text
                  style={[
                    styles.legendText,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  {secondaryLabel}
                </Text>
              </>
            ) : null}
          </View>
        )}
        <View style={{ position: 'relative', width: plotWidth }}>
          <LineChart
            height={positiveHeight}
            width={plotWidth}
            disableScroll
            data={data}
            data2={data2}
            data3={data3}
            color1={primaryColor}
            color2={secondaryColor}
            color3={ghost?.color ?? theme.colors.textSecondary}
            thickness3={1.5}
            strokeDashArray2={secondaryDashed ? [5, 4] : undefined}
            strokeDashArray3={[4, 4]}
            hideDataPoints3
            areaChart3={false}
            thickness={2}
            curved={false}
            hideDataPoints
            spacing={spacing}
            initialSpacing={sideSpacing}
            endSpacing={sideSpacing}
            {...axis}
            focusEnabled={!compact}
            focusTogether
            showStripOnFocus={!compact && !hasNegative}
            showDataPointOnFocus
            focusedDataPointRadius={5}
            unFocusOnPressOut={false}
            focusedDataPointIndex={compact ? undefined : selectedIndex * factor}
            onFocus={(_item: unknown, index: number) =>
              selectIndex(sampleToPointIndex(index, points.length, factor))
            }
            stripColor={theme.colors.textSecondary}
            stripOpacity={0.35}
            rulesLength={plotWidth}
            xAxisLength={plotWidth}
            hideRules={compact}
            hideYAxisText={compact}
            hideOrigin={compact}
            yAxisTextStyle={axisStyle}
            yAxisColor="transparent"
            xAxisColor={compact ? 'transparent' : theme.colors.border}
            rulesColor={theme.colors.border}
            rulesType="dashed"
            yAxisLabelWidth={yAxisLabelWidth}
            areaChart={compact}
            areaChart1={fillPrimary || compact}
            areaChart2={false}
            startFillColor1={primaryColor}
            endFillColor1={primaryColor}
            startOpacity1={0.14}
            endOpacity1={0.01}
            startFillColor={primaryColor}
            endFillColor={primaryColor}
            startOpacity={0.22}
            endOpacity={0}
            isAnimated={drawAnimation.isAnimated}
            animationDuration={drawAnimation.animationDuration}
            animateOnDataChange={drawAnimation.isAnimated}
            onDataChangeAnimationDuration={motion.base * 2}
            formatYLabel={(v) => formatCompactYuan(Number(v))}
          />
          {!compact && hasNegative && points.length > 1 ? (
            <View
              pointerEvents="none"
              style={[
                styles.crosshair,
                {
                  left: yAxisLabelWidth + sideSpacing + selectedIndex * pointSpacing,
                  top: 10,
                  height: totalHeight,
                  backgroundColor: theme.colors.textSecondary,
                },
              ]}
            />
          ) : null}
          {!compact && points.length > 1 ? (
            <GestureDetector gesture={scrubGesture}>
              <View
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel={`${primaryLabel} 趋势图，拖动查看各周期金额`}
                accessibilityValue={{
                  text: `${activeSelected.detailLabel ?? activeSelected.label} ${formatCentsWithSymbol(activeSelected.primary)}`,
                }}
                accessibilityActions={[
                  { name: 'increment' },
                  { name: 'decrement' },
                ]}
                onAccessibilityAction={(event) => {
                  if (event.nativeEvent.actionName === 'increment') stepPoint(1);
                  if (event.nativeEvent.actionName === 'decrement')
                    stepPoint(-1);
                }}
                style={StyleSheet.absoluteFill}
              />
            </GestureDetector>
          ) : null}
        </View>
        {!compact && hasNegative && (
          <View style={[styles.xAxisRow, { width: containerWidth }]}>
            {labelPositions.map((pointIndex) => {
              const point = points[pointIndex];
              if (!point) return null;
              return (
                <Text
                  key={`${pointIndex}-${point.label}`}
                  allowFontScaling={false}
                  numberOfLines={1}
                  style={[
                    axisStyle,
                    styles.xAxisLabel,
                    {
                      position: 'absolute',
                      left:
                        yAxisLabelWidth +
                        sideSpacing +
                        pointIndex * pointSpacing -
                        xAxisLabelWidth / 2,
                      width: xAxisLabelWidth,
                    },
                  ]}
                >
                  {point.label}
                </Text>
              );
            })}
          </View>
        )}
        {!compact && !hideReadout && (
          <View accessibilityLiveRegion="polite" style={{ paddingTop: 10, gap: 4 }}>
            <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>
              {activeSelected.secondaryDetailLabel
                ? `${primaryLabel} ${activeSelected.detailLabel ?? activeSelected.label} · ${secondaryLabel} ${activeSelected.secondaryDetailLabel}`
                : `${activeSelected.detailLabel ?? activeSelected.label} · ${copy.choosePoint}`}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
              <Text style={{ color: primaryColor, fontSize: 12 }}>
                {primaryLabel} {formatCentsWithSymbol(activeSelected.primary)}
              </Text>
              {activeSelected.secondary != null && (
                <Text style={{ color: secondaryColor, fontSize: 12 }}>
                  {secondaryLabel}{' '}
                  {formatCentsWithSymbol(activeSelected.secondary)}
                </Text>
              )}
            </View>
          </View>
        )}
      </Animated.View>
    </ChartStage>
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
  xAxisLabel: { textAlign: 'center', fontVariant: ['tabular-nums'] },
  xAxisRow: { height: 18, marginTop: 4, position: 'relative' },
  crosshair: { position: 'absolute', width: 1, opacity: 0.35 },
});
