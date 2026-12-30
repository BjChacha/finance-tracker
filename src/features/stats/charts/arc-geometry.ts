/**
 * 通用极坐标 / SVG 圆弧几何（纯函数，worklet 安全）。
 *
 * 角度约定：0° 指向 12 点方向，顺时针增加。所有圆环类图表
 * （环形图、旭日图、活动环）共用这一约定，避免各自维护一套角度换算。
 */

export type Point = { x: number; y: number };

export function polarPoint(
  cx: number,
  cy: number,
  radius: number,
  angleDeg: number,
): Point {
  "worklet";
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + radius * Math.sin(rad),
    y: cy - radius * Math.cos(rad),
  };
}

/**
 * 环形扇区路径：外弧顺时针画到终点，收回到内弧，再逆时针回到起点。
 * 起止角跨度应小于 360°（调用方负责留出缝隙；满圆会被拆成两段会破坏单一路径语义）。
 */
export function ringSegmentPath(
  cx: number,
  cy: number,
  innerRadius: number,
  outerRadius: number,
  startAngle: number,
  endAngle: number,
): string {
  "worklet";
  const span = endAngle - startAngle;
  if (!(span > 0) || !(outerRadius > 0)) return "";
  const clampedSpan = Math.min(span, 359.9);
  const end = startAngle + clampedSpan;
  const largeArc = clampedSpan > 180 ? 1 : 0;
  const outerStart = polarPoint(cx, cy, outerRadius, startAngle);
  const outerEnd = polarPoint(cx, cy, outerRadius, end);
  const innerEnd = polarPoint(cx, cy, Math.max(0, innerRadius), end);
  const innerStart = polarPoint(cx, cy, Math.max(0, innerRadius), startAngle);
  const round = (value: number) => Math.round(value * 100) / 100;
  return (
    `M ${round(outerStart.x)} ${round(outerStart.y)} ` +
    `A ${round(outerRadius)} ${round(outerRadius)} 0 ${largeArc} 1 ${round(outerEnd.x)} ${round(outerEnd.y)} ` +
    `L ${round(innerEnd.x)} ${round(innerEnd.y)} ` +
    `A ${round(Math.max(0, innerRadius))} ${round(Math.max(0, innerRadius))} 0 ${largeArc} 0 ${round(innerStart.x)} ${round(innerStart.y)} Z`
  );
}

/** 只有一条半径的圆弧（仪表盘刻度弧 / 圆环进度条） */
export function arcStrokePath(
  cx: number,
  cy: number,
  radius: number,
  startAngle: number,
  endAngle: number,
): string {
  "worklet";
  const span = endAngle - startAngle;
  if (!(span > 0) || !(radius > 0)) return "";
  const clampedSpan = Math.min(span, 359.9);
  const end = startAngle + clampedSpan;
  const largeArc = clampedSpan > 180 ? 1 : 0;
  const start = polarPoint(cx, cy, radius, startAngle);
  const finish = polarPoint(cx, cy, radius, end);
  const round = (value: number) => Math.round(value * 100) / 100;
  return `M ${round(start.x)} ${round(start.y)} A ${round(radius)} ${round(radius)} 0 ${largeArc} 1 ${round(finish.x)} ${round(finish.y)}`;
}
