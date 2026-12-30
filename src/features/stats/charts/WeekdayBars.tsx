import { useTheme } from '@/theme';
import { ChartEmpty } from './ChartEmpty';
import { VerticalBars } from './VerticalBars';

export type WeekdayBar = {
  label: string;
  /** 分 */
  value: number;
};

export type WeekdayBarsProps = {
  data: WeekdayBar[];
  height?: number;
  /** 可选参考线（如日均，单位：分） */
  reference?: { value: number; label?: string };
};

/**
 * 七根柱的星期分布（自绘，带点选聚焦与浮动读数）。
 *
 * 单序列、七根柱全部同色：这里要表达的是「形状」（哪几天高），
 * 而不是分类归属；把周末涂成红色会暗示「周末=坏」，那是判断而非事实。
 * 周末与工作日的对比结论放在图表上方的汇总行里用数字说。
 */
export function WeekdayBars({ data, height, reference }: WeekdayBarsProps) {
  const theme = useTheme();
  if (data.length === 0 || data.every((item) => item.value === 0)) {
    return <ChartEmpty />;
  }

  return (
    <VerticalBars
      groups={data.map((item) => ({
        label: item.label,
        values: [item.value],
      }))}
      series={[
        { key: 'value', label: '', color: theme.colors.primary },
      ]}
      height={height}
      reference={reference}
    />
  );
}
