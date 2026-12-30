import { fireEvent, render, screen } from '@testing-library/react-native';
import { ActivityRingsChart } from '../ActivityRingsChart';
import { DialGaugeChart } from '../DialGaugeChart';
import { ShareBarChart } from '../ShareBarChart';
import { SunburstChart } from '../SunburstChart';

describe('new chart components', () => {
  it('focuses a tapped activity ring and shows its metric in the center', () => {
    render(
      <ActivityRingsChart
        centerLabel="总览"
        centerFormatted="4 项"
        rings={[
          { id: 'move', label: '活动', value: 150, target: 100, color: '#EF4444' },
          { id: 'steps', label: '步数', value: 40, target: 100, color: '#F59E0B' },
        ]}
      />,
    );
    expect(screen.getByText('总览')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('活动 150%'));
    expect(screen.getByText('活动')).toBeTruthy();
    expect(screen.getByText('已超额达成')).toBeTruthy();
    expect(screen.getAllByText('150%').length).toBeGreaterThanOrEqual(1);
  });

  it('links ShareBar segments and breakdown rows through a shared selection', () => {
    const onSelect = jest.fn();
    render(
      <ShareBarChart
        showList
        onSelect={onSelect}
        items={[
          { id: 'a', label: 'A 类', value: 1000, color: '#F59E0B' },
          { id: 'b', label: 'B 类', value: 1000, color: '#3B82F6' },
        ]}
      />,
    );
    fireEvent.press(screen.getByLabelText('占比条：A 类 50%'));
    expect(onSelect).toHaveBeenLastCalledWith('a');
    // 已选中 a；再点对应列表行切回未选中
    fireEvent.press(screen.getByLabelText('A 类 ¥10.00 50%'));
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it('zooms into a parent sunburst slice and returns via the center button', () => {
    render(
      <SunburstChart
        items={[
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
        ]}
      />,
    );
    fireEvent.press(screen.getByLabelText('餐饮 ¥1.00'));
    expect(screen.getByLabelText('返回 餐饮')).toBeTruthy();
    expect(screen.getByLabelText('午餐 ¥0.60')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('返回 餐饮'));
    expect(screen.queryByLabelText('返回 餐饮')).toBeNull();
  });

  it('renders the knurl dial gauge with its rolling readout and accessible label', () => {
    render(
      <DialGaugeChart
        value={1.2}
        min={0}
        max={2}
        warningAt={1}
        dangerAt={1.5}
        target={1}
        peak={1.4}
        label="节奏"
        formatted="120%"
      />,
    );
    expect(screen.getByLabelText('节奏 120%')).toBeTruthy();
    expect(screen.getByText('120%')).toBeTruthy();
    expect(screen.getByText('节奏')).toBeTruthy();
  });
});
