import { StyleSheet, Text, View } from 'react-native';
import { ChartStage } from '@/components/motion/chart-stage';
import { GrowBar } from '@/components/motion/grow-bar';
import { ScalePressable } from '@/components/motion/scale-pressable';
import { StaggerItem } from '@/components/motion/stagger-item';
import { formatCentsWithSymbol } from '@/lib/money';
import { useTheme } from '@/theme';
import { ChartEmpty } from './ChartEmpty';
import { dashboardChartLayout } from './chart-layout';

export type HBarItem = {
  id: string;
  name: string;
  icon?: string;
  color: string;
  /** 分 */
  total: number;
  /** 占比 % */
  pct: number;
};

type Props = {
  items: HBarItem[];
  /** 传入即整行可点（如排行榜下钻到该分类的流水） */
  onPress?: (id: string) => void;
};

/** 水平条列表（纯 View 自绘），用于账户分布/分类排行 */
export function HBarList({ items, onPress }: Props) {
  const theme = useTheme();
  if (items.length === 0) return <ChartEmpty />;
  const max = Math.max(...items.map((i) => i.total), 1);

  return (
    <ChartStage variant="fade">
      <View style={styles.list}>
        {items.map((item, index) => {
          const body = (
            <>
              <View style={styles.row}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: item.color, marginRight: 6 }} />
                <Text style={[styles.name, { color: theme.colors.text }]} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={[styles.pct, { color: theme.colors.textSecondary }]}>
                  {`${item.pct}%`}
                </Text>
                <Text style={[styles.amount, { color: theme.colors.text }]}>
                  {formatCentsWithSymbol(item.total)}
                </Text>
              </View>
              <GrowBar
                percent={(item.total / max) * 100}
                color={item.color}
                height={dashboardChartLayout.rankTrackHeight}
                trackColor={theme.colors.border}
                delay={Math.min(index * 40, 240)}
              />
            </>
          );
          return (
            <StaggerItem key={item.id} index={index} stagger={40} maxDelay={240}>
              {onPress ? (
                <ScalePressable
                  accessibilityRole="button"
                  accessibilityLabel={`${item.name} ${formatCentsWithSymbol(item.total)} ${item.pct}%`}
                  onPress={() => onPress(item.id)}
                >
                  {body}
                </ScalePressable>
              ) : (
                <View>{body}</View>
              )}
            </StaggerItem>
          );
        })}
      </View>
    </ChartStage>
  );
}

const styles = StyleSheet.create({
  list: { gap: dashboardChartLayout.rankGap },
  row: { flexDirection: 'row', alignItems: 'center', marginBottom: 2 },
  name: { flex: 1, fontSize: 14 },
  pct: { fontSize: 12, width: 52, textAlign: 'right' },
  amount: { fontSize: 13, fontVariant: ['tabular-nums'], minWidth: 84, textAlign: 'right' },
});
