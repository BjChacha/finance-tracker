/**
 * 活动环（Activity Rings）几何：最多 4 圈同心目标环。
 *
 * 超过 100% 时不把弧拉成「一圈半」的非法数据：
 * - `clamped` 表示当前这一圈画到 0..1 的进度；
 * - `completedLaps` 表示已套在下面的一整圈（组成 >100% 的「叠圈」）；
 * - `overflow` 供渲染层补一层低透明度底圈，形成细微的叠压阴影感。
 */
export type ActivityRing = {
  id: string;
  label: string;
  value: number;
  target: number;
  color: string;
  /** 中心读数用展示文案；不传则显示百分比 */
  formatted?: string;
  targetLabel?: string;
};

export type ActivityRingGeometry = {
  id: string;
  label: string;
  color: string;
  value: number;
  target: number;
  /** 原始比值，可能 > 1；target<=0 时为 0 */
  ratio: number;
  /** 当前圈弧长比例 0..1 */
  clamped: number;
  /** 已经画满的整圈数量（>100% 时 >=1） */
  completedLaps: number;
  overflow: boolean;
  radius: number;
  strokeWidth: number;
  circumference: number;
  /** Circle strokeDashoffset（顺时针 -90° 旋转） */
  dashOffset: number;
};

export type ActivityRingsOptions = {
  /** 画布边长（正方形），默认 180 */
  size?: number;
  /** 环线宽，默认 size * 0.09 */
  strokeWidth?: number;
  /** 环与环之间的间隙，默认 4 */
  gap?: number;
  /** 最多渲染圈数，默认 4 */
  maxRings?: number;
};

export function activityRingRatio(value: number, target: number): number {
  if (!(target > 0)) return 0;
  if (!Number.isFinite(value) || !Number.isFinite(target)) return 0;
  return Math.max(0, value) / target;
}

export function activityRingsLayout(
  rings: readonly ActivityRing[],
  options: ActivityRingsOptions = {},
): ActivityRingGeometry[] {
  const size = options.size ?? 180;
  const strokeWidth = options.strokeWidth ?? size * 0.09;
  const gap = options.gap ?? 4;
  const maxRings = Math.max(1, options.maxRings ?? 4);
  const visible = rings.slice(0, maxRings);
  const center = size / 2;
  const outerRadius = Math.max(0, center - strokeWidth / 2 - 2);

  return visible.map((ring, index) => {
    const radius = Math.max(0, outerRadius - index * (strokeWidth + gap));
    const circumference = 2 * Math.PI * radius;
    const ratio = activityRingRatio(ring.value, ring.target);
    const whole = Math.floor(ratio);
    const fraction = ratio - whole;
    // 恰好 1.0 / 2.0 时 fraction=0 但当前圈应是完整的
    const isExactLap = ratio > 0 && fraction === 0;
    const clamped = ratio <= 0 ? 0 : isExactLap ? 1 : fraction;
    const completedLaps = ratio <= 0 ? 0 : Math.max(0, Math.ceil(ratio) - 1);
    return {
      id: ring.id,
      label: ring.label,
      color: ring.color,
      value: ring.value,
      target: ring.target,
      ratio,
      clamped,
      completedLaps,
      overflow: ratio > 1,
      radius,
      strokeWidth,
      circumference,
      dashOffset: circumference * (1 - clamped),
    };
  });
}
