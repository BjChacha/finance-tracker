import { Text } from 'react-native';
import { QueryNotice } from '@/features/dashboard/components';
import { dashboardText as copy } from '@/features/dashboard/labels';
import { useTheme } from '@/theme';
import { SunburstChart } from '../charts/SunburstChart';
import { useCategorySunburst } from '../hooks';
import type { BreakdownType, StatsRange } from '../repository';

/**
 * 旭日图视角：两级分类（一级内圈 → 二级外圈）。
 * 单独成组件是为了只在切换到「旭日」时才发起 sunburst 查询——
 * 默认的环形图视角不会为旭日图多跑一条聚合 SQL。
 */
export function SunburstBreakdown({
  range,
  type,
  onOpenCategory,
}: {
  range: StatsRange;
  type: BreakdownType;
  onOpenCategory: (id: string) => void;
}) {
  const { colors } = useTheme();
  const query = useCategorySunburst(range, type);
  return (
    <>
      <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
        {copy.sunburstHint}
      </Text>
      <QueryNotice queries={[query]} />
      {query.data ? (
        <SunburstChart
          items={query.data.map((group) => {
            const soleLeaf =
              group.children.length === 1 && group.children[0]!.id === group.id;
            return {
              id: group.id,
              label: group.label,
              color: group.color,
              value: group.total,
              children: soleLeaf
                ? undefined
                : group.children.map((child) => ({
                    id: child.id,
                    label: child.label,
                    value: child.total,
                    color: child.color,
                  })),
            };
          })}
          totalLabel={copy[type]}
          onPressNode={(id) => onOpenCategory(id)}
        />
      ) : null}
    </>
  );
}
