import {
  activityRingRatio,
  activityRingsLayout,
  type ActivityRing,
} from '../activity-rings-layout';

const ring = (id: string, value: number, target: number): ActivityRing => ({
  id,
  label: id,
  value,
  target,
  color: '#F59E0B',
});

describe('activityRingsLayout', () => {
  it('computes ratios, overflow laps and full-circle handling', () => {
    expect(activityRingRatio(50, 100)).toBe(0.5);
    expect(activityRingRatio(100, 100)).toBe(1);
    expect(activityRingRatio(250, 100)).toBe(2.5);
    expect(activityRingRatio(10, 0)).toBe(0);
    expect(activityRingRatio(Number.NaN, 100)).toBe(0);

    const [half, full, over, double] = activityRingsLayout([
      ring('half', 50, 100),
      ring('full', 100, 100),
      ring('over', 150, 100),
      ring('double', 200, 100),
    ]);
    expect(half!.clamped).toBeCloseTo(0.5);
    expect(half!.overflow).toBe(false);
    expect(half!.completedLaps).toBe(0);
    expect(full!.clamped).toBe(1);
    expect(full!.completedLaps).toBe(0);
    expect(over!.clamped).toBeCloseTo(0.5);
    expect(over!.overflow).toBe(true);
    expect(over!.completedLaps).toBe(1);
    expect(double!.clamped).toBe(1);
    expect(double!.overflow).toBe(true);
    expect(double!.completedLaps).toBe(1);
  });

  it('lays out up to four concentric rings with decreasing radii inside the canvas', () => {
    const rings = [
      ring('a', 30, 100),
      ring('b', 80, 100),
      ring('c', 60, 100),
      ring('d', 90, 100),
      ring('e', 10, 100),
    ];
    const geometry = activityRingsLayout(rings, { size: 180, strokeWidth: 16, gap: 4 });
    expect(geometry).toHaveLength(4);
    for (let index = 1; index < geometry.length; index += 1) {
      expect(geometry[index]!.radius).toBeLessThan(geometry[index - 1]!.radius);
    }
    for (const item of geometry) {
      expect(item.radius).toBeGreaterThan(0);
      expect(item.circumference).toBeCloseTo(2 * Math.PI * item.radius);
      expect(item.dashOffset).toBeCloseTo(
        item.circumference * (1 - item.clamped),
      );
      expect(item.radius + item.strokeWidth / 2).toBeLessThanOrEqual(90);
    }
  });

  it('handles empty rings and zero targets without NaN', () => {
    expect(activityRingsLayout([])).toEqual([]);
    const [zero] = activityRingsLayout([ring('zero', 100, 0)]);
    expect(zero!.ratio).toBe(0);
    expect(zero!.clamped).toBe(0);
    expect(zero!.dashOffset).toBeCloseTo(zero!.circumference);
    expect(Number.isNaN(zero!.dashOffset)).toBe(false);
  });
});
