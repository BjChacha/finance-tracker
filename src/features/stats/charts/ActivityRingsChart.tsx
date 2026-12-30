import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, {
  useAnimatedProps,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import Svg, { Circle, G } from "react-native-svg";
import { ChartStage } from "@/components/motion/chart-stage";
import { RollingNumber } from "@/components/motion/rolling-number";
import { fireSelectionHaptic } from "@/lib/haptics";
import { motion, useTheme } from "@/theme";
import { ChartEmpty } from "./ChartEmpty";
import {
  activityRingsLayout,
  activityRingRatio,
  type ActivityRing,
} from "./activity-rings-layout";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export type ActivityRingsChartProps = {
  rings: ActivityRing[];
  size?: number;
  centerLabel?: string;
  centerFormatted?: string;
  centerValue?: number;
  onSelectRing?: (id: string | null) => void;
};

type RingArcProps = {
  ring: ActivityRing;
  index: number;
  radius: number;
  strokeWidth: number;
  circumference: number;
  clamped: number;
  overflow: boolean;
  selected: boolean;
  anySelected: boolean;
  center: number;
  trackColor: string;
  onPress: () => void;
};

function RingArc({
  ring,
  index,
  radius,
  strokeWidth,
  circumference,
  clamped,
  overflow,
  selected,
  anySelected,
  center,
  trackColor,
  onPress,
}: RingArcProps) {
  const enter = useSharedValue(0);
  const focus = useSharedValue(selected ? 1 : 0);

  useEffect(() => {
    enter.value = 0;
    enter.value = withSpring(1, motion.spring.gentle);
  }, [clamped, enter]);

  useEffect(() => {
    focus.value = withSpring(selected ? 1 : 0, motion.spring.snappy);
  }, [focus, selected]);

  const arcProps = useAnimatedProps(() => ({
    strokeDashoffset: circumference * (1 - clamped * enter.value),
    strokeWidth: strokeWidth + 2.5 * focus.value,
    strokeOpacity:
      clamped <= 0 ? 0 : anySelected && !selected ? 0.28 : 1,
  }));

  const ratio = activityRingRatio(ring.value, ring.target);
  const display = ring.formatted ?? `${Math.round(ratio * 100)}%`;

  return (
    <>
      <Circle
        cx={center}
        cy={center}
        r={radius}
        stroke={trackColor}
        strokeWidth={strokeWidth}
        fill="none"
      />
      {overflow ? (
        <Circle
          cx={center}
          cy={center}
          r={radius}
          stroke={ring.color}
          strokeWidth={strokeWidth + 3}
          strokeOpacity={0.18}
          fill="none"
        />
      ) : null}
      <AnimatedCircle
        cx={center}
        cy={center}
        r={radius}
        stroke={ring.color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={[circumference, circumference]}
        fill="none"
        animatedProps={arcProps}
      />
      {/* 透明加宽命中圈：细环也能稳定点中 */}
      <Circle
        cx={center}
        cy={center}
        r={radius}
        stroke={ring.color}
        strokeOpacity={0.001}
        strokeWidth={strokeWidth + 10}
        fill="none"
        onPress={onPress}
        accessible
        accessibilityLabel={`${ring.label} ${display}`}
        testID={`activity-ring-${index}`}
      />
    </>
  );
}

/**
 * 活动环：最多 4 圈同心目标环 + 中心读数。
 * 点任意一圈聚焦该指标，中心切换展示其数值与目标；>100% 以低透明度底圈叠压。
 */
export function ActivityRingsChart({
  rings,
  size = 180,
  centerLabel,
  centerFormatted,
  centerValue,
  onSelectRing,
}: ActivityRingsChartProps) {
  const theme = useTheme();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const visible = rings.slice(0, 4);
  if (visible.length === 0) return <ChartEmpty />;

  const geometries = activityRingsLayout(visible, { size });
  const center = size / 2;
  const selectedRing =
    visible.find((ring) => ring.id === selectedId) ?? null;
  const selectedGeometry = selectedRing
    ? geometries.find((geometry) => geometry.id === selectedRing.id)
    : undefined;
  const ratio = selectedRing
    ? activityRingRatio(selectedRing.value, selectedRing.target)
    : 0;
  const displayValue = selectedRing
    ? (selectedRing.formatted ?? `${Math.round(ratio * 100)}%`)
    : (centerFormatted ?? "");
  const displayLabel = selectedRing ? selectedRing.label : centerLabel;
  const subtitle = selectedRing
    ? (selectedRing.targetLabel ??
      (selectedGeometry?.overflow ? "已超额达成" : undefined))
    : undefined;
  const rollingValue = selectedRing ? selectedRing.value : (centerValue ?? 0);
  const anySelected = selectedId !== null;

  const selectRing = (id: string) => {
    const next = selectedId === id ? null : id;
    setSelectedId(next);
    fireSelectionHaptic();
    onSelectRing?.(next);
  };

  return (
    <ChartStage variant="scale">
      <View style={{ width: size, height: size, alignSelf: "center" }}>
        <Svg width={size} height={size}>
          <G transform={`rotate(-90 ${center} ${center})`}>
            {visible.map((ring, index) => {
              const geometry = geometries[index]!;
              return (
                <RingArc
                  key={ring.id}
                  ring={ring}
                  index={index}
                  radius={geometry.radius}
                  strokeWidth={geometry.strokeWidth}
                  circumference={geometry.circumference}
                  clamped={geometry.clamped}
                  overflow={geometry.overflow}
                  selected={selectedId === ring.id}
                  anySelected={anySelected}
                  center={center}
                  trackColor={theme.colors.rail}
                  onPress={() => selectRing(ring.id)}
                />
              );
            })}
          </G>
        </Svg>
        <View
          pointerEvents="none"
          style={[styles.center, { width: size * 0.5, height: size * 0.5, top: size * 0.25, left: size * 0.25 }]}
        >
          {displayLabel ? (
            <Text
              numberOfLines={1}
              style={[styles.label, { color: theme.colors.textSecondary }]}
            >
              {displayLabel}
            </Text>
          ) : null}
          {displayValue ? (
            <RollingNumber
              value={rollingValue}
              formatted={displayValue}
              fontSize={Math.round(size * 0.12)}
              fontWeight="700"
              color={theme.colors.text}
              accessibilityLabel={displayValue}
            />
          ) : null}
          {subtitle ? (
            <Text
              numberOfLines={2}
              style={[styles.subtitle, { color: theme.colors.textSecondary }]}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>
    </ChartStage>
  );
}

const styles = StyleSheet.create({
  center: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  label: {
    fontSize: 11,
    fontWeight: "600",
    textAlign: "center",
  },
  subtitle: {
    fontSize: 10,
    textAlign: "center",
  },
});

export { activityRingsLayout, activityRingRatio };
export type { ActivityRing, ActivityRingGeometry } from "./activity-rings-layout";
