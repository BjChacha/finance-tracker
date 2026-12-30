import { monotonePath, type Pt } from './smooth-line';

export function sparklineGeometry(
  values: number[],
  width: number,
  height: number,
) {
  if (!values.length) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const y = (value: number) =>
    span === 0
      ? height / 2
      : height - 3 - ((value - min) / span) * (height - 6);
  const points: Pt[] = values.map((value, index) => ({
    x:
      values.length === 1
        ? width / 2
        : 3 + (index / (values.length - 1)) * (width - 6),
    y: y(value),
  }));
  const line = monotonePath(points);
  const first = points[0]!;
  const last = points[points.length - 1]!;
  return {
    // 单调三次插值：迷你曲线同样不允许被平滑到相邻点之外（0 附近尤其明显）
    path: line,
    /** 曲线下方填充区域（用于柔和面积光晕） */
    areaPath:
      points.length > 1
        ? `${line} L ${last.x},${height} L ${first.x},${height} Z`
        : '',
    last,
    zeroY: min < 0 && max > 0 ? y(0) : null,
  };
}
