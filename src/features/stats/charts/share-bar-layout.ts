/**
 * 占比分段条（Share Bar）布局：一条水平堆叠比例条，类似手机存储占用条。
 * 纯几何，单位是像素；比例 `pct` 始终相对数值总和（不是像素宽度）。
 */
export type ShareBarInput = {
  id: string;
  value: number;
};

export type ShareBarSegment = {
  id: string;
  value: number;
  /** 相对总值的比例 0..1 */
  pct: number;
  /** 相对容器左缘的起点（像素） */
  start: number;
  /** 分段宽度（像素） */
  width: number;
};

export type ShareBarLayoutOptions = {
  /** 每段之间留出的缝隙（像素） */
  gap?: number;
  /** 极小分段的保底宽度（像素） */
  minWidth?: number;
};

export function shareBarLayout(
  items: readonly ShareBarInput[],
  totalWidth: number,
  options: ShareBarLayoutOptions = {},
): ShareBarSegment[] {
  if (!(totalWidth > 0)) return [];
  const gap = Math.max(0, options.gap ?? 2);
  const minWidth = Math.max(0, options.minWidth ?? 2);
  const positive = items.filter(
    (item) => Number.isFinite(item.value) && item.value > 0,
  );
  if (positive.length === 0) return [];

  const count = positive.length;
  const total = positive.reduce((sum, item) => sum + item.value, 0);
  const gapTotal = gap * (count - 1);
  const usable = Math.max(0, totalWidth - gapTotal);

  let widths = positive.map((item) => (usable * item.value) / total);
  const fixed = new Set<number>();
  if (minWidth > 0) {
    if (minWidth * count >= usable) {
      widths = positive.map(() => usable / count);
    } else {
      for (let pass = 0; pass < count; pass += 1) {
        let changed = false;
        for (let index = 0; index < count; index += 1) {
          if (fixed.has(index) || widths[index]! >= minWidth) continue;
          fixed.add(index);
          changed = true;
        }
        if (!changed) break;
        const remaining = usable - fixed.size * minWidth;
        let freeTotal = 0;
        for (let index = 0; index < count; index += 1) {
          if (!fixed.has(index)) freeTotal += positive[index]!.value;
        }
        widths = widths.map((width, index) => {
          if (fixed.has(index)) return minWidth;
          if (freeTotal <= 0) return remaining / Math.max(1, count - fixed.size);
          return (remaining * positive[index]!.value) / freeTotal;
        });
      }
    }
  }

  let cursor = 0;
  return positive.map((item, index) => {
    const width = Math.max(0, widths[index]!);
    const segment: ShareBarSegment = {
      id: item.id,
      value: item.value,
      pct: item.value / total,
      start: cursor,
      width,
    };
    cursor += width + gap;
    return segment;
  });
}
