import { shareBarLayout } from '../share-bar-layout';

describe('shareBarLayout', () => {
  it('splits the available width proportionally with gaps and pct relative to total value', () => {
    const segments = shareBarLayout(
      [
        { id: 'a', value: 60 },
        { id: 'b', value: 30 },
        { id: 'c', value: 10 },
      ],
      204,
      { gap: 2 },
    );
    expect(segments).toHaveLength(3);
    expect(segments.reduce((sum, segment) => sum + segment.pct, 0)).toBeCloseTo(1);
    expect(segments[0]!.pct).toBeCloseTo(0.6);
    expect(segments[0]!.start).toBe(0);
    expect(segments[1]!.start).toBeCloseTo(segments[0]!.width + 2);
    const total = segments.reduce(
      (sum, segment) => sum + segment.width,
      0,
    );
    expect(total + 2 * 2).toBeCloseTo(204);
    expect(segments[0]!.width).toBeGreaterThan(segments[1]!.width);
    expect(segments[1]!.width).toBeGreaterThan(segments[2]!.width);
  });

  it('ignores non-positive values and returns empty for invalid width or total', () => {
    expect(shareBarLayout([{ id: 'a', value: 0 }], 100)).toEqual([]);
    expect(shareBarLayout([{ id: 'a', value: 10 }], 0)).toEqual([]);
    expect(shareBarLayout([{ id: 'a', value: 10 }], -5)).toEqual([]);
    const segments = shareBarLayout(
      [
        { id: 'a', value: 10 },
        { id: 'b', value: -5 },
        { id: 'c', value: Number.NaN },
      ],
      100,
    );
    expect(segments.map((segment) => segment.id)).toEqual(['a']);
  });

  it('keeps tiny shares at the minimum visible width', () => {
    const segments = shareBarLayout(
      [
        { id: 'big', value: 100000 },
        { id: 'tiny', value: 1 },
      ],
      100,
      { gap: 0, minWidth: 4 },
    );
    expect(segments[1]!.width).toBeGreaterThanOrEqual(4);
    expect(segments[0]!.width + segments[1]!.width).toBeCloseTo(100);
  });

  it('distributes evenly when the canvas is narrower than the minimum widths', () => {
    const segments = shareBarLayout(
      [
        { id: 'a', value: 1 },
        { id: 'b', value: 2 },
        { id: 'c', value: 3 },
      ],
      6,
      { gap: 0, minWidth: 5 },
    );
    for (const segment of segments) {
      expect(segment.width).toBeCloseTo(2);
    }
  });
});
