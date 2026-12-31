import type { ReactNode } from 'react';
import { useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Icon } from '@/components/Icon';
import { GeometricLoader } from '@/components/motion/geometric-loader';
import { RollingNumber } from '@/components/motion/rolling-number';
import { ScalePressable } from '@/components/motion/scale-pressable';
import { SlidingIndicator } from '@/components/motion/sliding-indicator';
import { formatPeriodTitle, type BudgetPeriod } from '@/lib/date';
import { formatCentsWithSymbol } from '@/lib/money';
import { radius, typography, useTheme, withAlpha } from '@/theme';
import type { PeriodSelection } from '@/lib/analytics-range';
import { dashboardText as copy } from './labels';

export const dashboardStyles = StyleSheet.create({
  content: { padding: 16, gap: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  between: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  number: { fontVariant: ['tabular-nums'], fontWeight: '600' },
});

/** 区块标题：编辑式标题（左对齐、粗体、紧凑字距）+ 发丝分隔线，替代通篇圆角卡片 */
export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        gap: 12,
        paddingTop: 18,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border,
      }}
    >
      <View style={dashboardStyles.between}>
        <Text
          accessibilityRole="header"
          style={{
            flex: 1,
            color: colors.text,
            ...typography.section,
          }}
        >
          {title}
        </Text>
        {action}
      </View>
      {children}
    </View>
  );
}

export function Card({
  title,
  action,
  children,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        padding: 18,
        gap: 14,
        borderRadius: radius.xl,
        backgroundColor: colors.card,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
      }}
    >
      {(title || action) && (
        <View style={dashboardStyles.between}>
          <Text
            accessibilityRole="header"
            style={{
              flex: 1,
              color: colors.text,
              ...typography.title,
            }}
          >
            {title}
          </Text>
          {action}
        </View>
      )}
      {children}
    </View>
  );
}

export function TextAction({
  label,
  onPress,
}: {
  label: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <ScalePressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 }}
    >
      <Text style={{ color: colors.primary, fontSize: 13, fontWeight: '600' }}>
        {label}
      </Text>
    </ScalePressable>
  );
}

export function PeriodControl({
  selection,
  setPeriod,
  shift,
  canNext,
  allSelected = false,
  onSelectAll,
  compact = false,
}: {
  selection: PeriodSelection;
  setPeriod: (period: BudgetPeriod) => void;
  shift: (delta: number) => void;
  canNext: boolean;
  allSelected?: boolean;
  onSelectAll?: () => void;
  compact?: boolean;
}) {
  const { colors } = useTheme();
  const options: (BudgetPeriod | 'allHistory')[] = ['month', 'quarter', 'year'];
  if (onSelectAll) options.push('allHistory');
  const selectedIndex = Math.max(
    0,
    options.findIndex((period) =>
      period === 'allHistory'
        ? allSelected
        : !allSelected && selection.period === period,
    ),
  );
  const [segmentWidth, setSegmentWidth] = useState(0);
  const padding = compact ? 3 : 4;
  const itemWidth =
    segmentWidth > 0 ? Math.max(0, (segmentWidth - padding * 2) / options.length) : 0;

  return (
    <View
      style={
        compact
          ? {
              // 自适应：◀ ▶ 块按内容宽度收缩，胶囊块占剩余宽度（有上下限），
              // 320dp 及以上单行放下；极窄屏/超大字体仍作为兜底允许换行（不重叠）
              flexDirection: 'row-reverse',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
            }
          : { gap: 8, flexDirection: 'column' }
      }
    >
      <View
        onLayout={(event) => setSegmentWidth(event.nativeEvent.layout.width)}
        style={{
          flexDirection: 'row',
          padding,
          borderRadius: radius.md + 2,
          backgroundColor: colors.card,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          ...(compact
            ? { flexGrow: 1, flexShrink: 1, minWidth: 132, maxWidth: 220 }
            : null),
        }}
      >
        <SlidingIndicator
          index={selectedIndex}
          trackWidth={segmentWidth}
          itemWidth={itemWidth}
          height={compact ? 38 : 40}
          radius={radius.sm}
          color={colors.selection}
          style={{ top: padding, left: padding }}
        />
        {options.map((period) => {
          const selected =
            period === 'allHistory'
              ? allSelected
              : !allSelected && selection.period === period;
          return (
            <ScalePressable
              key={period}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() =>
                period === 'allHistory' ? onSelectAll?.() : setPeriod(period)
              }
              hitSlop={{ top: 3, bottom: 3 }}
              style={{
                flex: 1,
                minHeight: compact ? 38 : 40,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: radius.sm,
              }}
            >
              <Text
                numberOfLines={1}
                style={{
                  color: selected ? colors.primary : colors.textSecondary,
                  fontWeight: '600',
                  fontSize: compact ? 13 : 14,
                }}
              >
                {period === 'allHistory' ? copy.all : copy[period]}
              </Text>
            </ScalePressable>
          );
        })}
      </View>
      {!allSelected && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: compact ? 0 : 16,
            flexShrink: 1,
          }}
        >
          <ScalePressable
            accessibilityRole="button"
            accessibilityLabel={copy.previousPeriod}
            onPress={() => shift(-1)}
            style={{ padding: compact ? 10 : 12 }}
            hitSlop={compact ? { left: 2, right: 2, top: 4, bottom: 4 } : undefined}
          >
            <Icon name="chevron-left" color={colors.primary} size={20} />
          </ScalePressable>
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={{
              fontWeight: '600',
              fontSize: compact ? 13 : 15,
              letterSpacing: compact ? 0 : -0.1,
              color: colors.text,
              flexShrink: 1,
            }}
          >
            {formatPeriodTitle(selection.period, selection.key)}
          </Text>
          <ScalePressable
            accessibilityRole="button"
            accessibilityLabel={copy.nextPeriod}
            disabled={!canNext}
            accessibilityState={{ disabled: !canNext }}
            onPress={() => shift(1)}
            style={{ padding: compact ? 10 : 12 }}
            hitSlop={compact ? { left: 2, right: 2, top: 4, bottom: 4 } : undefined}
          >
            <Icon
              name="chevron-right"
              color={canNext ? colors.primary : withAlpha(colors.textSecondary, 0.35)}
              size={20}
            />
          </ScalePressable>
        </View>
      )}
    </View>
  );
}

export function Amount({
  label,
  value,
  color,
  large = false,
  animated = false,
}: {
  label: string;
  value: number;
  color?: string;
  large?: boolean;
  animated?: boolean;
}) {
  const { colors } = useTheme();
  const formatted = formatCentsWithSymbol(value);
  return (
    <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 4 }}>
      <Text style={{ color: colors.textSecondary, ...typography.footnote }}>{label}</Text>
      {animated ? (
        <RollingNumber
          value={value}
          formatted={formatted}
          fontSize={large ? 34 : 16}
          fontWeight="600"
          color={color ?? colors.text}
          selectable
        />
      ) : (
        <Text
          selectable
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[
            dashboardStyles.number,
            {
              color: color ?? colors.text,
              fontSize: large ? 34 : 16,
              fontWeight: large ? '700' : '600',
              letterSpacing: large ? -0.6 : 0,
            },
          ]}
        >
          {formatted}
        </Text>
      )}
    </View>
  );
}

export function QueryNotice({
  queries,
}: {
  queries: {
    isPending: boolean;
    isError: boolean;
    refetch: () => unknown;
    /** React Query 会为被 `enabled: false` 关掉的查询保留 pending 状态，
     *  这里靠 fetchStatus 区分「在等数据」与「压根没发请求」 */
    fetchStatus?: string;
  }[];
}) {
  const { colors } = useTheme();
  const failed = queries.filter((query) => query.isError);
  if (failed.length)
    return (
      <View style={{ alignItems: 'center', padding: 20, gap: 8 }}>
        <Text accessibilityRole="alert" style={{ color: colors.expense }}>
          {copy.error}
        </Text>
        <TextAction
          label={copy.retry}
          onPress={() => failed.forEach((query) => void query.refetch())}
        />
      </View>
    );
  const loading = queries.some(
    (query) => query.isPending && query.fetchStatus !== 'idle',
  );
  if (loading)
    return (
      <View style={{ padding: 24, gap: 8 }}>
        <GeometricLoader variant="signal-return" size={30} />
        <Text style={{ textAlign: 'center', color: colors.textSecondary }}>
          {copy.loading}
        </Text>
      </View>
    );
  return null;
}
