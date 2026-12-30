import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { RollingNumber } from '@/components/motion/rolling-number';
import { DonutChart, ShareBarChart, TrendLineChart } from '@/features/stats';
import {
  useAccountDistribution,
  useNetWorthTrend,
} from '@/features/stats/hooks';
import { dayjs } from '@/lib/date';
import { formatCentsWithSymbol } from '@/lib/money';
import { useTheme } from '@/theme';
import { AssetCard } from './asset-card';
import {
  Card,
  dashboardStyles,
  PeriodControl,
  QueryNotice,
} from './components';
import { dashboardText as copy } from './labels';
import { usePeriod } from './use-period';

/** 净值趋势固定看最近 12 个月（与上方所选周期无关），是一年视角的基线 */
const NET_WORTH_MONTHS = 12;

export function AssetsScreen() {
  const params = useLocalSearchParams();
  const period = usePeriod(params, { withAll: true });
  const { colors } = useTheme();
  const mix = useAccountDistribution();
  const netWorth = useNetWorthTrend(NET_WORTH_MONTHS);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(
    null,
  );
  const [activeNetWorthIndex, setActiveNetWorthIndex] = useState<number | null>(
    null,
  );

  useEffect(() => {
    setSelectedAccountId(null);
  }, [mix.data]);

  useEffect(() => {
    setActiveNetWorthIndex(null);
  }, [netWorth.data]);

  const netWorthPoints = netWorth.data ?? [];
  const resolvedNetWorthIndex =
    activeNetWorthIndex != null &&
    activeNetWorthIndex >= 0 &&
    activeNetWorthIndex < netWorthPoints.length
      ? activeNetWorthIndex
      : netWorthPoints.length - 1;
  const activeNetWorthPoint =
    resolvedNetWorthIndex >= 0
      ? netWorthPoints[resolvedNetWorthIndex]
      : undefined;
  return (
    <ScrollView
      contentContainerStyle={[dashboardStyles.content, { paddingBottom: 40 }]}
      style={{ backgroundColor: colors.background }}
    >
      <PeriodControl
        {...period}
        allSelected={period.all}
        onSelectAll={() => period.setAll(true)}
      />
      {period.all && (
        <>
          <QueryNotice queries={[period.allStart]} />
          {period.allStart.data ? (
            <Text style={{ color: colors.textSecondary }}>
              {copy.allHistory} · {period.range.start} — {period.range.end}
            </Text>
          ) : null}
        </>
      )}
      <AssetCard
        range={period.range}
        granularity={period.granularity}
        detail
        enabled={!period.all || !!period.allStart.data}
      />
      {/* 账户构成：净值「是多少」，构成回答「在哪」 */}
      <Card title={copy.accountMix}>
        <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
          {copy.accountMixHint}
        </Text>
        <QueryNotice queries={[mix]} />
        {mix.data && (
          <View style={{ gap: 12 }}>
            <ShareBarChart
              items={mix.data.map((item) => ({
                id: item.id,
                label: item.name,
                value: item.total,
                color: item.color,
              }))}
              selectedId={selectedAccountId}
              onSelect={setSelectedAccountId}
              height={12}
            />
            <DonutChart
              data={mix.data.map((item) => ({
                id: item.id,
                label: item.name,
                value: item.total,
                color: item.color,
                pct: item.pct,
              }))}
              centerLabel={copy.assets}
              selectedId={selectedAccountId}
              onSelect={setSelectedAccountId}
            />
          </View>
        )}
      </Card>
      {/* 近 12 个月净值：跨周期的长期趋势，不随上方周期选择变化 */}
      <Card title={copy.netWorthRecent}>
        <QueryNotice queries={[netWorth]} />
        {netWorth.data && netWorth.data.length > 0 && (
          <>
            <View
              accessibilityLiveRegion="polite"
              style={{
                flexDirection: 'row',
                alignItems: 'flex-end',
                justifyContent: 'space-between',
                gap: 8,
                paddingBottom: 4,
              }}
            >
              <View style={{ gap: 2 }}>
                <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                  {activeNetWorthPoint
                    ? dayjs(`${activeNetWorthPoint.month}-01`).format('YYYY年M月')
                    : ''}
                </Text>
                <RollingNumber
                  value={activeNetWorthPoint?.value ?? 0}
                  formatted={formatCentsWithSymbol(
                    activeNetWorthPoint?.value ?? 0,
                  )}
                  fontSize={22}
                  fontWeight="600"
                  color={colors.text}
                  selectable
                />
              </View>
              <Text
                numberOfLines={1}
                style={{
                  color: colors.textSecondary,
                  fontSize: 10,
                  flexShrink: 1,
                  textAlign: 'right',
                }}
              >
                {copy.scrubHint}
              </Text>
            </View>
            <TrendLineChart
              points={netWorth.data.map((point) => ({
                // 固定两位月份：'26.2' 与 '25.12' 混排会让刻度看起来参差不齐
                label: dayjs(`${point.month}-01`).format('YY.MM'),
                detailLabel: point.month,
                primary: point.value,
              }))}
              primaryColor={colors.primary}
              primaryLabel={copy.netWorth}
              height={180}
              hideReadout
              onActivePointChange={(_point, index) =>
                setActiveNetWorthIndex(index)
              }
            />
          </>
        )}
      </Card>
    </ScrollView>
  );
}
