/**
 * 滚花仪表盘（Knurl Dial Gauge）几何：
 * 线性数值映射到表盘角度，给出安全/警惕/危险分区、目标刻度与峰值示数。
 *
 * 角度约定与 arc-geometry 一致：0° 指向 12 点，顺时针增加。
 * 默认扫过 -135°（左下）到 +135°（右下）共 270°。
 */
export type DialGaugeZoneKind = "safe" | "warning" | "danger";

export type DialGaugeZone = {
  kind: DialGaugeZoneKind;
  fromRatio: number;
  toRatio: number;
  fromAngle: number;
  toAngle: number;
};

export type DialGaugeInput = {
  value: number;
  min?: number;
  max?: number;
  /** 默认 -135 */
  startAngle?: number;
  /** 默认 135 */
  endAngle?: number;
  /** 警戒阈值（原始数值，与 value 同量纲） */
  warningAt?: number;
  /** 危险阈值（原始数值） */
  dangerAt?: number;
  /** 目标刻度（原始数值） */
  target?: number;
  /** 历史峰值示数（原始数值） */
  peak?: number;
  /** 主刻度数量；默认 5 */
  tickCount?: number;
};

export type DialGaugeGeometry = {
  min: number;
  max: number;
  /** 夹紧到 0..1 的比例 */
  ratio: number;
  /** 未夹紧的原始比例（max<=min 时为 0） */
  rawRatio: number;
  angle: number;
  startAngle: number;
  endAngle: number;
  sweep: number;
  zones: DialGaugeZone[];
  targetAngle: number | null;
  peakAngle: number | null;
  tickAngles: number[];
};

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function normalize(value: number, min: number, max: number): number {
  if (!(max > min)) return 0;
  if (!Number.isFinite(value)) return 0;
  return clamp((value - min) / (max - min), 0, 1);
}

export function gaugeAngleFor(
  value: number,
  min: number,
  max: number,
  startAngle = -135,
  endAngle = 135,
): number {
  const ratio = normalize(value, min, max);
  return startAngle + ratio * (endAngle - startAngle);
}

export function dialGaugeLayout(input: DialGaugeInput): DialGaugeGeometry {
  const min = input.min ?? 0;
  const max = input.max ?? 1;
  const startAngle = input.startAngle ?? -135;
  const endAngle = input.endAngle ?? 135;
  const sweep = endAngle - startAngle;
  const rawRatio =
    max > min && Number.isFinite(input.value)
      ? (input.value - min) / (max - min)
      : 0;
  const ratio = normalize(input.value, min, max);
  const angle = startAngle + ratio * sweep;

  const warningRatio =
    input.warningAt != null ? normalize(input.warningAt, min, max) : null;
  const dangerRatio =
    input.dangerAt != null ? normalize(input.dangerAt, min, max) : null;

  const boundaries: { kind: DialGaugeZoneKind; from: number; to: number }[] = [];
  const safeTo = warningRatio ?? dangerRatio ?? 1;
  if (safeTo > 0) boundaries.push({ kind: "safe", from: 0, to: safeTo });
  if (warningRatio != null) {
    const to = dangerRatio ?? 1;
    if (to > warningRatio) boundaries.push({ kind: "warning", from: warningRatio, to });
  }
  if (dangerRatio != null && dangerRatio < 1) {
    boundaries.push({ kind: "danger", from: dangerRatio, to: 1 });
  }

  const zones: DialGaugeZone[] = boundaries.map((zone) => ({
    kind: zone.kind,
    fromRatio: zone.from,
    toRatio: zone.to,
    fromAngle: startAngle + zone.from * sweep,
    toAngle: startAngle + zone.to * sweep,
  }));

  const angleOf = (value: number | undefined): number | null =>
    value == null || !Number.isFinite(value)
      ? null
      : startAngle + normalize(value, min, max) * sweep;

  const tickCount = Math.max(2, Math.floor(input.tickCount ?? 5));
  const tickAngles = Array.from(
    { length: tickCount },
    (_, index) => startAngle + (sweep * index) / (tickCount - 1),
  );

  return {
    min,
    max,
    ratio,
    rawRatio,
    angle,
    startAngle,
    endAngle,
    sweep,
    zones,
    targetAngle: angleOf(input.target),
    peakAngle: angleOf(input.peak),
    tickAngles,
  };
}
