import {
  VISIBLE_ACCOUNT_COUNT,
  buildVisibleAccounts,
  filterAccountsByQuery,
} from '../visible-accounts';

type Account = { id: string; name: string };

const accounts: Account[] = [
  { id: 'a1', name: '微信钱包' },
  { id: 'a2', name: '现金' },
  { id: 'a3', name: '支付宝' },
  { id: 'a4', name: 'CMB 信用卡' },
  { id: 'a5', name: '招商银行储蓄卡（工资卡）' },
];

describe('VISIBLE_ACCOUNT_COUNT', () => {
  it('默认露出 4 个账户', () => {
    expect(VISIBLE_ACCOUNT_COUNT).toBe(4);
  });
});

describe('buildVisibleAccounts', () => {
  it('无选中时返回推荐顺序前缀', () => {
    expect(buildVisibleAccounts(accounts, 3, null).map((a) => a.id)).toEqual(['a1', 'a2', 'a3']);
  });

  it('选中项在前缀内时原样返回且不重排', () => {
    expect(buildVisibleAccounts(accounts, 3, 'a2').map((a) => a.id)).toEqual(['a1', 'a2', 'a3']);
  });

  it('选中项在前缀外时替换前缀最后一项且不修改原数组', () => {
    const snapshot = accounts.map((a) => a.id);
    expect(buildVisibleAccounts(accounts, 3, 'a5').map((a) => a.id)).toEqual(['a1', 'a2', 'a5']);
    expect(accounts.map((a) => a.id)).toEqual(snapshot);
  });

  it('选中项恰为前缀最后一项时原样返回', () => {
    expect(buildVisibleAccounts(accounts, 3, 'a3').map((a) => a.id)).toEqual(['a1', 'a2', 'a3']);
  });

  it('count 覆盖全部账户时原样返回不触发替换', () => {
    expect(buildVisibleAccounts(accounts, 5, 'a5').map((a) => a.id)).toEqual([
      'a1',
      'a2',
      'a3',
      'a4',
      'a5',
    ]);
    expect(buildVisibleAccounts(accounts, 99, 'a5').length).toBe(5);
  });

  it('count 为 0 或负数时返回空数组', () => {
    expect(buildVisibleAccounts(accounts, 0, 'a5')).toEqual([]);
    expect(buildVisibleAccounts(accounts, -2, null)).toEqual([]);
  });

  it('selectedId 不存在时原样返回前缀', () => {
    expect(buildVisibleAccounts(accounts, 3, 'ghost').map((a) => a.id)).toEqual(['a1', 'a2', 'a3']);
  });
});

describe('filterAccountsByQuery', () => {
  it('空串或纯空白串返回全部账户且保持原顺序', () => {
    expect(filterAccountsByQuery(accounts, '').map((a) => a.id)).toEqual([
      'a1',
      'a2',
      'a3',
      'a4',
      'a5',
    ]);
    expect(filterAccountsByQuery(accounts, '   ').map((a) => a.id)).toEqual([
      'a1',
      'a2',
      'a3',
      'a4',
      'a5',
    ]);
  });

  it('按名称去除首尾空白并忽略大小写做子串匹配', () => {
    expect(filterAccountsByQuery(accounts, ' cmb ').map((a) => a.id)).toEqual(['a4']);
    expect(filterAccountsByQuery(accounts, '工资').map((a) => a.id)).toEqual(['a5']);
  });

  it('无匹配项时返回空数组', () => {
    expect(filterAccountsByQuery(accounts, '不存在')).toEqual([]);
  });
});
