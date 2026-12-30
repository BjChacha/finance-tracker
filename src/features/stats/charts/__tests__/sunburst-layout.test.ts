import { sunburstLayout, type SunburstNode } from '../sunburst-layout';

const nodes: SunburstNode[] = [
  {
    id: 'food',
    label: '餐饮',
    value: 100,
    color: '#F97316',
    children: [
      { id: 'lunch', label: '午餐', value: 60, color: '#FDBA74' },
      { id: 'dinner', label: '晚餐', value: 40, color: '#FB923C' },
    ],
  },
  {
    id: 'transport',
    label: '交通',
    value: 50,
    color: '#0EA5E9',
    children: [{ id: 'metro', label: '地铁', value: 50 }],
  },
];

describe('sunburstLayout', () => {
  it('lays parents in the inner ring and children in the outer ring within parent spans', () => {
    const layout = sunburstLayout(nodes, { size: 240 });
    expect(layout.total).toBe(150);
    expect(layout.focus).toBeNull();
    const parents = layout.arcs.filter((arc) => arc.depth === 0);
    const children = layout.arcs.filter((arc) => arc.depth === 1);
    expect(parents.map((arc) => arc.id)).toEqual(['food', 'transport']);
    expect(children.map((arc) => arc.id)).toEqual(['lunch', 'dinner', 'metro']);

    const food = parents.find((arc) => arc.id === 'food')!;
    const lunch = children.find((arc) => arc.id === 'lunch')!;
    const dinner = children.find((arc) => arc.id === 'dinner')!;
    expect(food.endAngle - food.startAngle).toBeGreaterThan(
      lunch.endAngle - lunch.startAngle,
    );
    expect(lunch.startAngle).toBeGreaterThanOrEqual(food.startAngle);
    expect(dinner.endAngle).toBeLessThanOrEqual(food.endAngle);
    expect(lunch.startAngle).toBeLessThan(dinner.startAngle);
    for (const arc of layout.arcs) {
      expect(arc.path.startsWith('M ')).toBe(true);
      expect(arc.path).not.toMatch(/NaN/);
      expect(arc.endAngle).toBeGreaterThan(arc.startAngle);
    }
  });

  it('zooms a focused parent into its children filling the ring', () => {
    const layout = sunburstLayout(nodes, { size: 240, focusId: 'food' });
    expect(layout.focus).toMatchObject({ id: 'food', label: '餐饮', value: 100 });
    expect(layout.arcs).toHaveLength(2);
    expect(layout.arcs.every((arc) => arc.depth === 0 && arc.parentId === 'food')).toBe(true);
    const [lunch, dinner] = layout.arcs;
    expect(lunch!.value).toBe(60);
    expect(dinner!.value).toBe(40);
    expect(lunch!.endAngle - lunch!.startAngle).toBeGreaterThan(
      dinner!.endAngle - dinner!.startAngle,
    );
    expect(lunch!.path).not.toMatch(/NaN/);
  });

  it('falls back to the root layout for an unknown or leafless focus', () => {
    const unknown = sunburstLayout(nodes, { size: 240, focusId: 'nope' });
    expect(unknown.focus).toBeNull();
    expect(unknown.arcs.filter((arc) => arc.depth === 0)).toHaveLength(2);

    const leafless = sunburstLayout(
      [{ id: 'single', label: '单一', value: 10, color: '#111111' }],
      { size: 240, focusId: 'single' },
    );
    expect(leafless.focus).toBeNull();
    expect(leafless.arcs).toHaveLength(1);
  });

  it('handles zero data and zero size safely', () => {
    const empty = sunburstLayout([], { size: 240 });
    expect(empty.arcs).toEqual([]);
    expect(empty.total).toBe(0);
    const tiny = sunburstLayout(nodes, { size: 0 });
    expect(tiny.arcs).toEqual([]);
    const zero = sunburstLayout(
      [{ id: 'z', label: '零', value: 0, color: '#000000', children: [] }],
      { size: 240 },
    );
    expect(zero.arcs).toEqual([]);
    expect(zero.total).toBe(0);
  });
});
