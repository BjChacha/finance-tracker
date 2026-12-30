import { dialGaugeLayout, gaugeAngleFor } from '../dial-gauge-layout';

describe('dialGaugeLayout', () => {
  it('maps values to angles and clamps to the dial sweep', () => {
    expect(gaugeAngleFor(0, 0, 100)).toBe(-135);
    expect(gaugeAngleFor(50, 0, 100)).toBe(0);
    expect(gaugeAngleFor(100, 0, 100)).toBe(135);
    expect(gaugeAngleFor(150, 0, 100)).toBe(135);
    expect(gaugeAngleFor(-20, 0, 100)).toBe(-135);

    const layout = dialGaugeLayout({ value: 150, min: 0, max: 100 });
    expect(layout.ratio).toBe(1);
    expect(layout.rawRatio).toBe(1.5);
    expect(layout.angle).toBe(135);
    expect(layout.sweep).toBe(270);
  });

  it('builds ordered safe / warning / danger zones covering the dial', () => {
    const layout = dialGaugeLayout({
      value: 0.5,
      min: 0,
      max: 1,
      warningAt: 0.7,
      dangerAt: 0.9,
    });
    expect(layout.zones.map((zone) => zone.kind)).toEqual([
      'safe',
      'warning',
      'danger',
    ]);
    expect(layout.zones[0]!.fromRatio).toBe(0);
    expect(layout.zones[0]!.toRatio).toBeCloseTo(0.7);
    expect(layout.zones[1]!.fromRatio).toBeCloseTo(0.7);
    expect(layout.zones[1]!.toRatio).toBeCloseTo(0.9);
    expect(layout.zones[2]!.fromRatio).toBeCloseTo(0.9);
    expect(layout.zones[2]!.toRatio).toBe(1);
    for (let index = 1; index < layout.zones.length; index += 1) {
      expect(layout.zones[index - 1]!.toAngle).toBeCloseTo(
        layout.zones[index]!.fromAngle,
      );
    }
  });

  it('places target and peak markers and evenly spaced tick angles', () => {
    const layout = dialGaugeLayout({
      value: 1.2,
      min: 0,
      max: 2,
      target: 1,
      peak: 1.5,
      tickCount: 5,
    });
    expect(layout.targetAngle).toBe(0);
    expect(layout.peakAngle).toBeCloseTo(67.5);
    expect(layout.tickAngles).toHaveLength(5);
    expect(layout.tickAngles[0]).toBe(-135);
    expect(layout.tickAngles[4]).toBe(135);
    expect(layout.tickAngles[2]).toBe(0);
    expect(layout.targetAngle).not.toBeNull();

    const noMarkers = dialGaugeLayout({ value: 0.2 });
    expect(noMarkers.targetAngle).toBeNull();
    expect(noMarkers.peakAngle).toBeNull();
    expect(noMarkers.zones.map((zone) => zone.kind)).toEqual(['safe']);
  });

  it('handles degenerate ranges and non-finite values safely', () => {
    const flat = dialGaugeLayout({ value: 5, min: 10, max: 10 });
    expect(flat.ratio).toBe(0);
    expect(flat.rawRatio).toBe(0);
    expect(flat.angle).toBe(-135);
    expect(Number.isNaN(flat.angle)).toBe(false);

    const nan = dialGaugeLayout({ value: Number.NaN, min: 0, max: 1 });
    expect(nan.ratio).toBe(0);
    expect(nan.angle).toBe(-135);
  });
});
