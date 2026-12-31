import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { Icon } from '@/components/Icon';
import { ScalePressable } from '@/components/motion/scale-pressable';
import type { CategorySlice } from '@/features/stats/repository';
import { ShareBarChart } from '@/features/stats/charts/ShareBarChart';
import { CategoryTreemap } from '@/features/stats/charts/CategoryTreemap';
import { formatCentsWithSymbol } from '@/lib/money';
import { trendColor } from '@/lib/trend';
import { motion, radius, typography, useTheme, withAlpha } from '@/theme';
import { CategorySheet } from './category-sheet';
import { dashboardStyles, TextAction } from './components';
import { dashboardText as copy } from './labels';

function CategoryRow({
  item,
  total,
  delta,
  previous,
  showComposition,
  selected,
  dimmed,
  onPress,
}: {
  item: CategorySlice;
  total: number;
  delta: number;
  previous?: CategorySlice[];
  showComposition: boolean;
  selected: boolean;
  dimmed: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const focus = useSharedValue(selected ? 1 : 0);
  const dim = useSharedValue(dimmed ? 1 : 0);

  useEffect(() => {
    focus.value = withSpring(selected ? 1 : 0, motion.spring.snappy);
    dim.value = withSpring(dimmed ? 1 : 0, motion.spring.snappy);
  }, [dim, dimmed, focus, selected]);

  const rowStyle = useAnimatedStyle(() => ({
    opacity: 1 - 0.5 * dim.value,
  }));
  const highlightStyle = useAnimatedStyle(() => ({
    opacity: focus.value,
  }));

  return (
    <Animated.View style={[styles.rowWrap, rowStyle]}>
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          styles.rowHighlight,
          { backgroundColor: withAlpha(item.color, 0.12) },
          highlightStyle,
        ]}
      />
      <ScalePressable
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={`${item.name} ${formatCentsWithSymbol(item.total)} ${item.pct}% ${copy.details}`}
        onPress={onPress}
        style={{ minHeight: 52, paddingVertical: 10, gap: 6 }}
      >
        <View style={dashboardStyles.between}>
          <View
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <View
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: item.color,
              }}
            />
            <Text style={{ color: colors.text, fontSize: 14, fontWeight: '500', flex: 1 }}>
              {item.name}
            </Text>
          </View>
          <Text
            style={[
              dashboardStyles.number,
              { color: colors.text, fontSize: 14 },
            ]}
          >
            {formatCentsWithSymbol(item.total)}
          </Text>
          <Icon
            name="chevron-right"
            size={14}
            color={colors.textSecondary}
          />
        </View>
        {!showComposition && (
          <View
            style={{
              height: 5,
              borderRadius: 3,
              backgroundColor: colors.rail,
              overflow: 'hidden',
            }}
          >
            <View
              style={{
                height: 5,
                borderRadius: 3,
                width: `${(item.total / total) * 100}%`,
                backgroundColor: item.color,
              }}
            />
          </View>
        )}
        <View style={dashboardStyles.between}>
          <Text style={[{ color: colors.textSecondary }, typography.caption]}>
            {copy.percent} {item.pct}%
          </Text>
          {previous && (
            <Text
              style={{
                ...typography.caption,
                color: trendColor(delta, false, colors),
              }}
            >
              {copy.versus} {delta > 0 ? '+' : ''}
              {formatCentsWithSymbol(delta)}
            </Text>
          )}
        </View>
      </ScalePressable>
    </Animated.View>
  );
}

export function CategoryList({
  items,
  previous,
  onPress,
  initiallyExpanded = false,
  expandable = true,
  showComposition = false,
}: {
  items: CategorySlice[];
  previous?: CategorySlice[];
  onPress: (item: CategorySlice) => void;
  initiallyExpanded?: boolean;
  /** 是否允许在列表内折叠/展开；全量面板里传 false（始终铺开） */
  expandable?: boolean;
  showComposition?: boolean;
}) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const before = new Map(
    previous?.map((item) => [item.categoryId, item.total]),
  );
  const total = Math.max(
    1,
    items.reduce((sum, item) => sum + item.total, 0),
  );
  if (!items.length)
    return (
      <Text style={{ color: colors.textSecondary, lineHeight: 22 }}>
        {copy.emptySpending}
      </Text>
    );
  const activeExists =
    selectedId != null && items.some((item) => item.categoryId === selectedId);
  const visibleItems = expanded || !expandable ? items : items.slice(0, 5);
  return (
    <View style={{ gap: 6 }}>
      {items.length > 1 && !showComposition && (
        <ShareBarChart
          items={items.map((item) => ({
            id: item.categoryId,
            label: item.name,
            value: item.total,
            color: item.color,
          }))}
          selectedId={selectedId}
          onSelect={setSelectedId}
          height={12}
        />
      )}
      {showComposition && items.length > 1 && (
        <CategoryTreemap
          items={items}
          onPress={(item) => {
            setSelectedId(item.categoryId);
            onPress(item);
          }}
          onShowAll={() => setSheetOpen(true)}
          selectedId={selectedId}
          onSelect={setSelectedId}
        />
      )}
      {visibleItems.map((item) => {
        const delta = item.total - (before.get(item.categoryId) ?? 0);
        return (
          <CategoryRow
            key={item.categoryId}
            item={item}
            total={total}
            delta={delta}
            previous={previous}
            showComposition={showComposition && items.length > 1}
            selected={selectedId === item.categoryId}
            dimmed={activeExists && selectedId !== item.categoryId}
            onPress={() => {
              setSelectedId(item.categoryId);
              onPress(item);
            }}
          />
        );
      })}
      {expandable && items.length > 5 && (
        <TextAction
          label={expanded ? copy.showLess : copy.showAll}
          onPress={() => setExpanded(!expanded)}
        />
      )}
      <CategorySheet
        visible={sheetOpen}
        items={items}
        previous={previous}
        onPress={onPress}
        onClose={() => setSheetOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  rowWrap: { position: 'relative', borderRadius: radius.md },
  rowHighlight: { borderRadius: radius.md },
});
