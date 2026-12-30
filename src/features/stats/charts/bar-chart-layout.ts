import { lineAxis } from "./line-axis";

/**
 * 竖向柱状图几何（分组对比 / 星期分布共用）。
 * 纯函数：输入分组与像素尺寸，输出坐标轴刻度、组中心与每根柱的位置尺寸。
 * 数值单位是「分」，坐标轴与刻度按「元」计算（与既有图表一致）。
 */
export type VerticalBarGroup = {
  label: string;
  /** 每组内按序列顺序排列的分值 */
  values: readonly number[];
};

export type VerticalBarRect = {
  key: string;
  groupIndex: number;
  seriesIndex: number;
  label: string;
  value: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type VerticalBarGroupBox = {
  label: string;
  index: number;
  centerX: number;
  left: number;
  right: number;
};

export type VerticalBarLayoutOptions = {
  width: number;
  height: number;
  axisLabelWidth?: number;
  paddingTop?: number;
  paddingBottom?: number;
  paddingRight?: number;
  /** 参考线数值（分） */
  reference?: number;
};

export type VerticalBarLayout = {
  plot: { left: number; top: number; width: number; height: number };
  axis: ReturnType<typeof lineAxis>;
  ticks: { value: number; y: number }[];
  bars: VerticalBarRect[];
  groups: VerticalBarGroupBox[];
  referenceY: number | null;
};

const DEFAULT_AXIS_LABEL_WIDTH = 48;
const DEFAULT_PADDING_TOP = 10;
const DEFAULT_PADDING_BOTTOM = 24;
const DEFAULT_PADDING_RIGHT = 8;

export function verticalBarLayout(
  groups: readonly VerticalBarGroup[],
  options: VerticalBarLayoutOptions,
): VerticalBarLayout {
  const width = options.width;
  const height = options.height;
  const axisLabelWidth = options.axisLabelWidth ?? DEFAULT_AXIS_LABEL_WIDTH;
  const paddingTop = options.paddingTop ?? DEFAULT_PADDING_TOP;
  const paddingBottom = options.paddingBottom ?? DEFAULT_PADDING_BOTTOM;
  const paddingRight = options.paddingRight ?? DEFAULT_PADDING_RIGHT;
  const plotLeft = axisLabelWidth;
  const plotTop = paddingTop;
  const plotWidth = Math.max(0, width - axisLabelWidth - paddingRight);
  const plotHeight = Math.max(0, height - paddingTop - paddingBottom);

  const seriesCount = groups.reduce(
    (max, group) => Math.max(max, group.values.length),
    1,
  );
  const yuanValues: number[] = [0];
  for (const group of groups) {
    for (const value of group.values) {
      if (Number.isFinite(value)) yuanValues.push(value / 100);
    }
  }
  if (options.reference != null && Number.isFinite(options.reference)) {
    yuanValues.push(options.reference / 100);
  }
  const axis = lineAxis(yuanValues);
  const span = Math.max(1e-6, axis.maxValue);
  const yFor = (yuan: number) =>
    plotTop + plotHeight - (yuan / span) * plotHeight;
  const baseline = plotTop + plotHeight;

  const ticks = Array.from({ length: axis.noOfSections + 1 }, (_, index) => {
    const value = index * axis.stepValue;
    return { value, y: yFor(value) };
  });

  const groupCount = Math.max(1, groups.length);
  const groupWidth = plotWidth / groupCount;
  const groupInnerPad = Math.min(14, groupWidth * 0.16);
  const usableGroupWidth = Math.max(0, groupWidth - groupInnerPad * 2);
  const seriesGap =
    seriesCount > 1 ? Math.min(4, usableGroupWidth * 0.08) : 0;
  const barWidth = Math.max(
    2,
    Math.min(
      28,
      (usableGroupWidth - seriesGap * (seriesCount - 1)) / seriesCount,
    ),
  );
  const barsPerGroupWidth = barWidth * seriesCount + seriesGap * (seriesCount - 1);

  const bars: VerticalBarRect[] = [];
  const groupBoxes: VerticalBarGroupBox[] = [];
  groups.forEach((group, groupIndex) => {
    const groupStart = plotLeft + groupIndex * groupWidth;
    const groupContentStart =
      groupStart + (groupWidth - barsPerGroupWidth) / 2;
    groupBoxes.push({
      label: group.label,
      index: groupIndex,
      left: groupStart,
      right: groupStart + groupWidth,
      centerX: groupStart + groupWidth / 2,
    });
    for (let seriesIndex = 0; seriesIndex < seriesCount; seriesIndex += 1) {
      const raw = group.values[seriesIndex] ?? 0;
      const value = Number.isFinite(raw) && raw > 0 ? raw : 0;
      const top = yFor(value / 100);
      const x = groupContentStart + seriesIndex * (barWidth + seriesGap);
      bars.push({
        key: `${groupIndex}:${seriesIndex}`,
        groupIndex,
        seriesIndex,
        label: group.label,
        value,
        x,
        y: Math.min(top, baseline),
        width: barWidth,
        height: Math.max(0, baseline - top),
      });
    }
  });

  const referenceY =
    options.reference != null && Number.isFinite(options.reference)
      ? yFor(options.reference / 100)
      : null;

  return {
    plot: { left: plotLeft, top: plotTop, width: plotWidth, height: plotHeight },
    axis,
    ticks,
    bars,
    groups: groupBoxes,
    referenceY,
  };
}
