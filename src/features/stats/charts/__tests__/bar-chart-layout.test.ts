import { verticalBarLayout } from '../bar-chart-layout';

describe('verticalBarLayout', () => {
  it('places grouped bars inside the plot with heights proportional to values', () => {
    const layout = verticalBarLayout(
      [
        { label: 'A', values: [10000, 5000] },
        { label: 'B', values: [20000, 10000] },
      ],
      { width: 320, height: 200 },
    );
    expect(layout.bars).toHaveLength(4);
    expect(layout.groups).toHaveLength(2);
    const aIncome = layout.bars[0]!;
    const bIncome = layout.bars[2]!;
    expect(bIncome.height).toBeCloseTo(aIncome.height * 2, 1);
    const aExpense = layout.bars[1]!;
    expect(aIncome.height).toBeCloseTo(aExpense.height * 2, 1);
    for (const bar of layout.bars) {
      expect(bar.x).toBeGreaterThanOrEqual(layout.plot.left);
      expect(bar.x + bar.width).toBeLessThanOrEqual(
        layout.plot.left + layout.plot.width + 0.01,
      );
      expect(bar.y + bar.height).toBeCloseTo(
        layout.plot.top + layout.plot.height,
        1,
      );
      expect(bar.height).toBeGreaterThanOrEqual(0);
    }
    expect(layout.ticks.length).toBeGreaterThan(1);
    expect(layout.ticks[0]!.value).toBe(0);
    expect(layout.ticks[0]!.y).toBeCloseTo(layout.plot.top + layout.plot.height);
    expect(layout.ticks[layout.ticks.length - 1]!.y).toBeLessThan(layout.ticks[0]!.y);
  });

  it('supports a reference line and keeps zero groups safe', () => {
    const layout = verticalBarLayout(
      [{ label: 'A', values: [1000] }, { label: 'B', values: [0] }],
      { width: 300, height: 160, reference: 500 },
    );
    expect(layout.referenceY).not.toBeNull();
    expect(layout.referenceY!).toBeGreaterThan(layout.plot.top);
    expect(layout.referenceY!).toBeLessThan(layout.plot.top + layout.plot.height);
    const zeroBar = layout.bars[1]!;
    expect(zeroBar.height).toBe(0);
    expect(Number.isNaN(zeroBar.y)).toBe(false);
  });

  it('handles empty and degenerate canvases without NaN', () => {
    const empty = verticalBarLayout([], { width: 300, height: 180 });
    expect(empty.bars).toEqual([]);
    expect(empty.groups).toEqual([]);
    const tiny = verticalBarLayout([{ label: 'A', values: [100] }], {
      width: 0,
      height: 0,
    });
    for (const bar of tiny.bars) {
      expect(Number.isNaN(bar.x)).toBe(false);
      expect(Number.isNaN(bar.height)).toBe(false);
    }
  });
});
