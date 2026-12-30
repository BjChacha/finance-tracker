import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { Icon } from '@/components/Icon';
import { ChartStage } from '@/components/motion/chart-stage';
import { ScalePressable } from '@/components/motion/scale-pressable';
import { StaggerItem } from '@/components/motion/stagger-item';
import type { CategorySlice } from '../repository';
import { fireSelectionHaptic } from '@/lib/haptics';
import { formatCentsWithSymbol } from '@/lib/money';
import { motion, useTheme } from '@/theme';
import { dashboardText as copy } from '@/features/dashboard/labels';
import { treemapLayout } from './treemap-layout';

type Tile = {
  key: string;
  value: number;
  name: string;
  color: string;
  category?: CategorySlice;
};

type TreemapTileProps = {
  item: Tile;
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  total: number;
  selected: boolean;
  dimmed: boolean;
  onPress: () => void;
};

function TreemapTile({
  item,
  index,
  x,
  y,
  width: w,
  height: h,
  total,
  selected,
  dimmed,
  onPress,
}: TreemapTileProps) {
  const { colors, dark } = useTheme();
  const focus = useSharedValue(selected ? 1 : 0);
  const dim = useSharedValue(dimmed ? 1 : 0);

  useEffect(() => {
    focus.value = withSpring(selected ? 1 : 0, motion.spring.snappy);
    dim.value = withSpring(dimmed ? 1 : 0, motion.spring.snappy);
  }, [dim, dimmed, focus, selected]);

  const dimStyle = useAnimatedStyle(() => ({
    opacity: 1 - 0.58 * dim.value,
  }));
  const focusStyle = useAnimatedStyle(() => ({
    opacity: focus.value,
  }));

  const showName = w >= 34 && h >= 20;
  const showPct = w >= 52 && h >= 56;
  const interactive = w >= 44 && h >= 44;
  const padding = showName
    ? Math.min(10, Math.max(3, Math.round(w / 10)))
    : 0;
  const pct = Math.round((item.value / total) * 1000) / 10;

  const tileStyle = {
    position: 'absolute' as const,
    left: x,
    top: y,
    width: w,
    height: h,
    borderWidth: 1.5,
    borderColor: colors.background,
    borderRadius: 7,
    overflow: 'hidden' as const,
    backgroundColor: colors.card,
  };

  const content = (
    <View
      pointerEvents="none"
      style={{
        flex: 1,
        justifyContent: 'center',
        padding,
      }}
    >
      {showName && (
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={{
            fontSize: w >= 90 ? 12 : 10,
            color: colors.text,
            fontWeight: '600',
          }}
        >
          {item.name}
        </Text>
      )}
      {showPct && (
        <Text
          numberOfLines={1}
          style={{
            fontSize: w > 100 ? 22 : 15,
            color: colors.text,
            fontWeight: '600',
            fontVariant: ['tabular-nums'],
            marginTop: 3,
          }}
        >
          {pct}%
        </Text>
      )}
    </View>
  );

  return (
    <StaggerItem index={index} stagger={45} maxDelay={270}>
      <Animated.View style={[tileStyle, dimStyle]}>
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: item.color, opacity: dark ? 0.28 : 0.18 },
          ]}
        />
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              borderWidth: 2,
              borderColor: colors.primary,
              borderRadius: 5,
            },
            focusStyle,
          ]}
        />
        {interactive ? (
          <ScalePressable
            accessible
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={`${item.name} ${formatCentsWithSymbol(item.value)} ${pct}%`}
            onPress={onPress}
            style={StyleSheet.absoluteFill}
          >
            {content}
          </ScalePressable>
        ) : (
          <View
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            style={{ flex: 1 }}
          >
            {content}
          </View>
        )}
      </Animated.View>
    </StaggerItem>
  );
}

export type CategoryTreemapProps = {
  items: CategorySlice[];
  onPress: (item: CategorySlice) => void;
  onShowAll: () => void;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
};

export function CategoryTreemap({
  items,
  onPress,
  onShowAll,
  selectedId,
  onSelect,
}: CategoryTreemapProps) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const [innerSelected, setInnerSelected] = useState<string | null>(null);
  const controlled = selectedId !== undefined;
  const activeKey = controlled ? selectedId : innerSelected;
  const sorted = items
    .filter((item) => item.total > 0)
    .slice()
    .sort((a, b) => b.total - a.total);
  const total = sorted.reduce((sum, item) => sum + item.total, 0);
  const tiles: Tile[] = sorted.slice(0, 5).map((category) => ({
    key: category.categoryId,
    name: category.name,
    value: category.total,
    color: category.color,
    category,
  }));
  const remainder = sorted.slice(5).reduce((sum, item) => sum + item.total, 0);
  if (remainder > 0)
    tiles.push({
      key: 'remainder',
      name: copy.otherCategories,
      value: remainder,
      color: colors.textSecondary,
    });
  if (total <= 0) return null;
  const height = 132;
  const cornerWidth = 48;
  const cornerHeight = 32;
  const activeExists =
    activeKey != null && tiles.some((tile) => tile.key === activeKey);

  const selectKey = (key: string) => {
    const next = activeKey === key ? null : key;
    if (!controlled) setInnerSelected(next);
    fireSelectionHaptic();
    onSelect?.(next === 'remainder' ? null : next);
  };

  return (
    <ChartStage variant="fade">
      <View>
        <View
          testID="category-treemap"
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          style={{ height, width: '100%' }}
        >
          {treemapLayout(tiles, width, height).map(
            ({ item, x, y, width: w, height: h }, index) => (
              <TreemapTile
                key={item.key}
                item={item}
                index={index}
                x={x}
                y={y}
                width={w}
                height={h}
                total={total}
                selected={activeKey === item.key}
                dimmed={activeExists && activeKey !== item.key}
                onPress={() => {
                  selectKey(item.key);
                  if (item.category) onPress(item.category);
                  else onShowAll();
                }}
              />
            ),
          )}
          {/* 右下角常驻入口：面积图放不下的小分类在这里能看全 */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.allCategories}
            hitSlop={{ top: 10, left: 10 }}
            onPress={onShowAll}
            style={{
              position: 'absolute',
              right: 0,
              bottom: 0,
              width: cornerWidth,
              height: cornerHeight,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.card,
              borderTopLeftRadius: 8,
              borderBottomRightRadius: 7,
              borderWidth: 1.5,
              borderColor: colors.background,
            }}
          >
            <Icon name="more-horizontal" size={16} color={colors.textSecondary} />
          </Pressable>
        </View>
        <Text style={{ color: colors.textSecondary, fontSize: 10, marginTop: 7 }}>
          {copy.areaMeaning}
        </Text>
      </View>
    </ChartStage>
  );
}
