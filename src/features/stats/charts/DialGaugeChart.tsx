import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, {
  useAnimatedProps,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import Svg, { Circle, G, Line, Path } from "react-native-svg";
import { ChartStage } from "@/components/motion/chart-stage";
import { RollingNumber } from "@/components/motion/rolling-number";
import { useTheme } from "@/theme";
import { arcStrokePath, polarPoint } from "./arc-geometry";
import {
  dialGaugeLayout,
  type DialGaugeInput,
  type DialGaugeZoneKind,
} from "./dial-gauge-layout";

const AnimatedLine = Animated.createAnimatedComponent(Line);

export type DialGaugeChartProps = Omit<DialGaugeInput, "value"> & {
  value: number;
  label: string;
  /** 中心滚动数字的展示文案 */
  formatted: string;
  height?: number;
  hint?: string;
};

function zoneColor(kind: DialGaugeZoneKind, colors: ReturnType<typeof useTheme>["colors"]): string {
  if (kind === "danger") return colors.expense;
  if (kind === "warning") return colors.warning;
  return colors.income;
}

/**
 * 滚花仪表盘（Knurl Dial Gauge）：
 * 阻尼弹簧指针（带轻微过冲）、峰值示数、目标刻度、警惕/危险分区弧与滚动读数。
 * 适用于消费节奏、预算消耗、储蓄率等「单一比率」指标。
 */
export function DialGaugeChart({
  value,
  min = 0,
  max = 1,
  startAngle = -135,
  endAngle = 135,
  warningAt,
  dangerAt,
  target,
  peak,
  tickCount = 5,
  label,
  formatted,
  height = 200,
  hint,
}: DialGaugeChartProps) {
  const theme = useTheme();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const width = measuredWidth > 0 ? measuredWidth : 300;

  const geometry = dialGaugeLayout({
    value,
    min,
    max,
    startAngle,
    endAngle,
    warningAt,
    dangerAt,
    target,
    peak,
    tickCount,
  });

  const radius = Math.max(36, Math.min(width / 2 - 18, height * 0.35));
  const centerX = width / 2;
  const centerY = height * 0.5;
  const needleLength = radius - 16;

  const needleAngle = useSharedValue(startAngle);
  useEffect(() => {
    needleAngle.value = withSpring(geometry.angle, {
      damping: 11,
      stiffness: 170,
      mass: 0.9,
    });
  }, [geometry.angle, needleAngle]);

  const needleProps = useAnimatedProps(() => {
    const rad = (needleAngle.value * Math.PI) / 180;
    return {
      x2: centerX + needleLength * Math.sin(rad),
      y2: centerY - needleLength * Math.cos(rad),
    };
  });
  const tailProps = useAnimatedProps(() => {
    const rad = (needleAngle.value * Math.PI) / 180;
    return {
      x2: centerX - 10 * Math.sin(rad),
      y2: centerY + 10 * Math.cos(rad),
    };
  });

  const trackPath = arcStrokePath(
    centerX,
    centerY,
    radius,
    geometry.startAngle,
    geometry.endAngle,
  );

  return (
    <ChartStage variant="scale">
      <View
        onLayout={(event) => setMeasuredWidth(event.nativeEvent.layout.width)}
        style={{ width: "100%", height, position: "relative" }}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`${label} ${formatted}`}
      >
        <Svg width={width} height={height}>
          <Path
            d={trackPath}
            stroke={theme.colors.rail}
            strokeWidth={13}
            strokeLinecap="round"
            fill="none"
          />
          {geometry.zones.map((zone) => (
            <Path
              key={`${zone.kind}-${zone.fromRatio}`}
              d={arcStrokePath(
                centerX,
                centerY,
                radius,
                zone.fromAngle,
                zone.toAngle,
              )}
              stroke={zoneColor(zone.kind, theme.colors)}
              strokeOpacity={zone.kind === "safe" ? 0.5 : 0.82}
              strokeWidth={9}
              strokeLinecap="butt"
              fill="none"
            />
          ))}
          {geometry.tickAngles.map((angle) => {
            const inner = polarPoint(centerX, centerY, radius + 8, angle);
            const outer = polarPoint(centerX, centerY, radius + 14, angle);
            return (
              <Line
                key={`tick-${angle}`}
                x1={inner.x}
                y1={inner.y}
                x2={outer.x}
                y2={outer.y}
                stroke={theme.colors.border}
                strokeWidth={1.5}
                strokeLinecap="round"
              />
            );
          })}
          {geometry.targetAngle != null ? (
            <G>
              <Line
                x1={polarPoint(centerX, centerY, radius - 9, geometry.targetAngle).x}
                y1={polarPoint(centerX, centerY, radius - 9, geometry.targetAngle).y}
                x2={polarPoint(centerX, centerY, radius + 11, geometry.targetAngle).x}
                y2={polarPoint(centerX, centerY, radius + 11, geometry.targetAngle).y}
                stroke={theme.colors.text}
                strokeWidth={2}
                strokeLinecap="round"
              />
            </G>
          ) : null}
          {geometry.peakAngle != null ? (
            <Circle
              cx={polarPoint(centerX, centerY, radius + 11, geometry.peakAngle).x}
              cy={polarPoint(centerX, centerY, radius + 11, geometry.peakAngle).y}
              r={3.2}
              fill={theme.colors.textSecondary}
              stroke={theme.colors.card}
              strokeWidth={1.2}
            />
          ) : null}
          <AnimatedLine
            x1={centerX}
            y1={centerY}
            stroke={theme.colors.text}
            strokeWidth={3}
            strokeLinecap="round"
            animatedProps={needleProps}
          />
          <AnimatedLine
            x1={centerX}
            y1={centerY}
            stroke={theme.colors.text}
            strokeWidth={3}
            strokeLinecap="round"
            animatedProps={tailProps}
          />
          <Circle
            cx={centerX}
            cy={centerY}
            r={6}
            fill={theme.colors.text}
            stroke={theme.colors.card}
            strokeWidth={2}
          />
        </Svg>
        <View
          pointerEvents="none"
          style={[
            styles.readout,
            {
              left: 0,
              width,
              top: centerY + radius * 0.26,
            },
          ]}
        >
          <Text
            numberOfLines={1}
            style={[styles.label, { color: theme.colors.textSecondary }]}
          >
            {label}
          </Text>
          <RollingNumber
            value={value}
            formatted={formatted}
            fontSize={Math.round(Math.min(30, Math.max(20, height * 0.15)))}
            fontWeight="700"
            color={theme.colors.text}
            accessibilityLabel={formatted}
          />
        </View>
        {hint ? (
          <Text
            pointerEvents="none"
            numberOfLines={1}
            style={[
              styles.hint,
              { color: theme.colors.textSecondary, bottom: 2 },
            ]}
          >
            {hint}
          </Text>
        ) : null}
      </View>
    </ChartStage>
  );
}

const styles = StyleSheet.create({
  readout: {
    position: "absolute",
    alignItems: "center",
    gap: 1,
  },
  label: {
    fontSize: 11,
    fontWeight: "600",
  },
  hint: {
    position: "absolute",
    left: 8,
    right: 8,
    fontSize: 10,
    textAlign: "center",
  },
});

export { dialGaugeLayout, gaugeAngleFor } from "./dial-gauge-layout";
export type {
  DialGaugeGeometry,
  DialGaugeInput,
  DialGaugeZone,
  DialGaugeZoneKind,
} from "./dial-gauge-layout";
