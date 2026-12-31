import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { ScalePressable } from '@/components/motion/scale-pressable';
import { SlidingIndicator } from '@/components/motion/sliding-indicator';
import { useTrend } from '@/features/stats/hooks';
import { ChartEmpty } from '@/features/stats/charts/ChartEmpty';
import { DialGaugeChart } from '@/features/stats/charts/DialGaugeChart';
import { TrendLineChart } from '@/features/stats/charts/TrendLineChart';
import { cumulativeComparison } from '@/features/stats/spending-comparison';
import type { DateRange } from '@/lib/analytics-range';
import type { TrendGranularity } from '@/features/stats/transform';
import { typography, useTheme } from '@/theme';
import { QueryNotice, Section, TextAction } from './components';
import { dashboardText as copy } from './labels';

type PaceView = 'gauge' | 'trend';

export function SpendingPace({
  range,
  comparison,
  granularity,
  onDetails,
}: {
  range: DateRange;
  comparison: DateRange;
  granularity: TrendGranularity;
  onDetails: () => void;
}) {
  const { colors } = useTheme();
  const [view, setView] = useState<PaceView>('gauge');
  const [tabWidth, setTabWidth] = useState(0);
  const current = useTrend('day', range);
  const previous = useTrend('day', comparison);
  const points = useMemo(
    () =>
      cumulativeComparison(
        current.data ?? [],
        previous.data ?? [],
        granularity,
      ),
    [current.data, previous.data, granularity],
  );

  const views: { id: PaceView; label: string }[] = [
    { id: 'gauge', label: copy.viewGauge },
    { id: 'trend', label: copy.viewTrend },
  ];
  const tabGap = 16;
  const tabItemWidth =
    tabWidth > 0
      ? Math.max(0, (tabWidth - tabGap * (views.length - 1)) / views.length)
      : 0;
  const activeIndex = Math.max(
    0,
    views.findIndex((item) => item.id === view),
  );

  const lastPoint = points[points.length - 1];
  const currentTotal = lastPoint?.primary ?? 0;
  const previousTotal = lastPoint?.secondary ?? 0;
  const ratio =
    previousTotal > 0
      ? currentTotal / previousTotal
      : currentTotal > 0
        ? 2
        : 0;
  const peakRatio = points.reduce(
    (max, point) =>
      point.secondary != null && point.secondary > 0
        ? Math.max(max, point.primary / point.secondary)
        : max,
    0,
  );
  const formattedRatio = `${Math.round(ratio * 100)}%`;

  return (
    <Section
      title={copy.spendingPace}
      action={<TextAction label={copy.moreAnalysis} onPress={onDetails} />}
    >
      <View
        onLayout={(event) => setTabWidth(event.nativeEvent.layout.width)}
        style={{ flexDirection: 'row', gap: tabGap }}
      >
        <SlidingIndicator
          index={activeIndex}
          trackWidth={tabWidth}
          itemWidth={tabItemWidth}
          gap={tabGap}
          height={2}
          radius={1}
          color={colors.primary}
          style={{ bottom: 0, top: undefined }}
        />
        {views.map((item) => {
          const active = item.id === view;
          return (
            <ScalePressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setView(item.id)}
              style={{ paddingBottom: 5 }}
            >
              <Text
                style={{
                  color: active ? colors.text : colors.textSecondary,
                  ...typography.subhead,
                  fontWeight: active ? '600' : '500',
                }}
              >
                {item.label}
              </Text>
            </ScalePressable>
          );
        })}
      </View>
      <Text style={{ ...typography.caption, color: colors.textSecondary }}>
        {view === 'gauge'
          ? copy.paceGaugeHint
          : `${copy.cumulativeSpending} · ${copy.alignedProgress}`}
      </Text>
      <QueryNotice queries={[current, previous]} />
      {current.data && previous.data && (
        <View style={{ paddingVertical: 8 }}>
          {view === 'gauge' ? (
            points.length > 0 ? (
              <DialGaugeChart
                value={ratio}
                min={0}
                max={2}
                warningAt={1}
                dangerAt={1.2}
                target={1}
                peak={peakRatio > 0 ? Math.min(2, peakRatio) : undefined}
                label={copy.paceRatio}
                formatted={formattedRatio}
                height={190}
              />
            ) : (
              <ChartEmpty />
            )
          ) : (
            <TrendLineChart
              points={points}
              primaryColor={colors.primary}
              primaryLabel={copy.currentPeriod}
              secondaryColor={colors.textSecondary}
              secondaryLabel={copy.comparisonPeriod}
              secondaryDashed
              fillPrimary
              height={155}
            />
          )}
        </View>
      )}
    </Section>
  );
}
