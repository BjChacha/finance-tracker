import { predictActiveProject, type AutoTagProject, type ProjectAutoTagStats } from '../auto-tag';

function project(overrides: Partial<AutoTagProject> = {}): AutoTagProject {
  return {
    id: 'p1',
    name: '日本旅行',
    status: 'active',
    archived: 0,
    startDateKey: null,
    endDateKey: null,
    ...overrides,
  };
}

const baseInput = { dateKey: '2026-04-10', currency: 'CNY', note: '午饭' };

describe('predictActiveProject', () => {
  it('按项目起止日期命中（含边界，缺省边界视为开放）', () => {
    const trip = project({ startDateKey: '2026-04-01', endDateKey: '2026-04-10' });
    expect(predictActiveProject([trip], baseInput)?.id).toBe('p1');
    expect(
      predictActiveProject([trip], { ...baseInput, dateKey: '2026-04-01' })?.id,
    ).toBe('p1');
    expect(
      predictActiveProject([trip], { ...baseInput, dateKey: '2026-04-11' }),
    ).toBeNull();

    const openStart = project({ startDateKey: '2026-04-01' });
    expect(
      predictActiveProject([openStart], { ...baseInput, dateKey: '2026-05-20' })?.id,
    ).toBe('p1');
    const openEnd = project({ endDateKey: '2026-04-30' });
    expect(
      predictActiveProject([openEnd], { ...baseInput, dateKey: '2026-03-01' })?.id,
    ).toBe('p1');
  });

  it('外币交易按主币种 + 最近交易前后 3 天命中', () => {
    const trip = project({ id: 'jp', name: '关西行' });
    const stats: Record<string, ProjectAutoTagStats> = {
      jp: { dominantCurrency: 'JPY', latestDateKey: '2026-04-10' },
    };
    expect(
      predictActiveProject([trip], {
        dateKey: '2026-04-13',
        currency: 'JPY',
        note: '便利店',
        projectStats: stats,
      })?.id,
    ).toBe('jp');
    expect(
      predictActiveProject([trip], {
        dateKey: '2026-04-14',
        currency: 'JPY',
        note: '便利店',
        projectStats: stats,
      }),
    ).toBeNull();
    // 币种不一致不命中
    expect(
      predictActiveProject([trip], {
        dateKey: '2026-04-10',
        currency: 'USD',
        note: '便利店',
        projectStats: stats,
      }),
    ).toBeNull();
    // 本位币不参与币种规则
    expect(
      predictActiveProject([trip], {
        dateKey: '2026-04-10',
        currency: 'CNY',
        note: '晚饭',
        projectStats: { jp: { dominantCurrency: 'CNY', latestDateKey: '2026-04-10' } },
      }),
    ).toBeNull();
  });

  it('备注包含项目名称时命中（忽略大小写）', () => {
    const trip = project({ id: 'osaka', name: 'Osaka Trip' });
    expect(
      predictActiveProject([trip], {
        dateKey: '2026-04-10',
        currency: 'CNY',
        note: 'osaka trip 门票',
      })?.id,
    ).toBe('osaka');
    expect(predictActiveProject([trip], { ...baseInput, note: '门票' })).toBeNull();
  });

  it('忽略已结项与已归档项目', () => {
    const completed = project({
      id: 'done',
      status: 'completed',
      startDateKey: '2026-04-01',
      endDateKey: '2026-04-30',
    });
    const archived = project({
      id: 'old',
      archived: 1,
      startDateKey: '2026-04-01',
      endDateKey: '2026-04-30',
    });
    expect(predictActiveProject([completed, archived], baseInput)).toBeNull();
  });

  it('按日期 > 币种 > 备注的优先级返回首个命中项目', () => {
    const byNote = project({ id: 'note', name: '装修' });
    const byDate = project({
      id: 'date',
      name: '搬家',
      startDateKey: '2026-04-01',
      endDateKey: '2026-04-30',
    });
    expect(
      predictActiveProject([byNote, byDate], { ...baseInput, note: '装修 搬家' })?.id,
    ).toBe('date');
  });
});
