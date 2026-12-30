import { fireEvent, render, screen } from '@testing-library/react-native';
import { showDialog } from '@/components/dialog';
import { CategorySuggestionsCard } from '../components/CategorySuggestionsCard';
import {
  useAdoptAddCategorySuggestion,
  useAdoptRemoveCategorySuggestion,
  useCategorySuggestions,
  useDismissCategorySuggestion,
  useRefreshCategorySuggestions,
} from '../suggestion-hooks';
import type {
  CategoryAddSuggestion,
  CategoryRemoveSuggestion,
  CategorySuggestionsStore,
} from '../suggestion-types';

jest.mock('../suggestion-hooks', () => ({
  useCategorySuggestions: jest.fn(),
  useRefreshCategorySuggestions: jest.fn(),
  useAdoptAddCategorySuggestion: jest.fn(),
  useAdoptRemoveCategorySuggestion: jest.fn(),
  useDismissCategorySuggestion: jest.fn(),
}));
jest.mock('@/components/dialog', () => ({ showDialog: jest.fn() }));

const useSuggestionsMock = jest.mocked(useCategorySuggestions);
const useRefreshMock = jest.mocked(useRefreshCategorySuggestions);
const useAdoptAddMock = jest.mocked(useAdoptAddCategorySuggestion);
const useAdoptRemoveMock = jest.mocked(useAdoptRemoveCategorySuggestion);
const useDismissMock = jest.mocked(useDismissCategorySuggestion);
const showDialogMock = jest.mocked(showDialog);

const ADD: CategoryAddSuggestion = {
  key: 'add:咖啡店',
  name: '咖啡店',
  type: 'expense',
  parentCategoryId: 'cat-food',
  parentCategoryName: '餐饮',
  icon: 'coffee',
  color: '#F97316',
  reason: '近90天有3笔咖啡备注，适合单独统计',
  sampleNotes: ['瑞幸', '星巴克'],
  txCount: 3,
  totalYuan: 60,
  source: 'ai',
};

const REMOVE: CategoryRemoveSuggestion = {
  key: 'remove:cat-pet',
  categoryId: 'cat-pet',
  categoryName: '宠物',
  type: 'expense',
  parentCategoryName: null,
  icon: 'cat',
  color: '#F59E0B',
  reason: '近180天 0 笔记录（历史共2笔）',
  mergeTargetId: null,
  mergeTargetName: null,
  txCount180d: 0,
  totalTxCount: 2,
  isPreset: false,
  source: 'offline',
};

const STORE: CategorySuggestionsStore = {
  generatedAt: 1,
  dataSignature: 'sig',
  periodDays: 90,
  additions: [ADD],
  removals: [REMOVE],
};

const refreshMutate = jest.fn();
const adoptAddMutate = jest.fn();
const adoptRemoveMutate = jest.fn();
const dismissMutate = jest.fn();

function setup(options: { store: CategorySuggestionsStore | null; refreshing?: boolean }) {
  useSuggestionsMock.mockReturnValue({
    data: options.store,
  } as unknown as ReturnType<typeof useCategorySuggestions>);
  useRefreshMock.mockReturnValue({
    mutateAsync: refreshMutate,
    isPending: options.refreshing ?? false,
  } as unknown as ReturnType<typeof useRefreshCategorySuggestions>);
  useAdoptAddMock.mockReturnValue({
    mutateAsync: adoptAddMutate,
    isPending: false,
  } as unknown as ReturnType<typeof useAdoptAddCategorySuggestion>);
  useAdoptRemoveMock.mockReturnValue({
    mutateAsync: adoptRemoveMutate,
    isPending: false,
  } as unknown as ReturnType<typeof useAdoptRemoveCategorySuggestion>);
  useDismissMock.mockReturnValue({
    mutateAsync: dismissMutate,
    isPending: false,
  } as unknown as ReturnType<typeof useDismissCategorySuggestion>);
}

beforeEach(() => {
  jest.clearAllMocks();
  refreshMutate.mockResolvedValue({
    ran: true,
    updated: true,
    aiUsed: false,
    offlineOnly: true,
    failed: false,
    store: null,
  });
  adoptAddMutate.mockResolvedValue('new-id');
  adoptRemoveMutate.mockResolvedValue(undefined);
  dismissMutate.mockResolvedValue(undefined);
});

function renderedText(): string {
  return JSON.stringify(screen.toJSON()) ?? '';
}

function expectNoProviderNames() {
  const text = renderedText();
  expect(text).not.toMatch(/deepseek/i);
  expect(text).not.toMatch(/openai|chatgpt|\bgpt\b|claude|gemini/i);
}

describe('CategorySuggestionsCard', () => {
  it('没有建议时展示紧凑体检卡与「立即分析」，点击触发手动分析', () => {
    setup({ store: null });

    render(<CategorySuggestionsCard />);

    expect(screen.getByText('根据近期备注智能体检分类')).toBeTruthy();
    expect(screen.getByText('立即分析')).toBeTruthy();
    expect(screen.queryByText('分类智能建议')).toBeNull();
    expectNoProviderNames();

    fireEvent.press(screen.getByText('立即分析'));
    expect(refreshMutate).toHaveBeenCalledTimes(1);
  });

  it('分析中展示加载态「正在分析近期备注…」', () => {
    setup({ store: null, refreshing: true });

    render(<CategorySuggestionsCard />);

    expect(screen.getByText('正在分析近期备注…')).toBeTruthy();
    expect(screen.queryByText('立即分析')).toBeNull();
  });

  it('展示建议新增/建议移除的完整信息与操作，且不含模型服务商名', () => {
    setup({ store: STORE });

    render(<CategorySuggestionsCard />);

    expect(screen.getByText('分类智能建议')).toBeTruthy();
    expect(screen.getByText('重新分析')).toBeTruthy();
    expect(screen.getByText('建议新增')).toBeTruthy();
    expect(screen.getByText('咖啡店')).toBeTruthy();
    expect(screen.getByText(/归入：餐饮/)).toBeTruthy();
    expect(screen.getByText('瑞幸')).toBeTruthy();
    expect(screen.getByText('星巴克')).toBeTruthy();
    expect(screen.getByText('采纳新增')).toBeTruthy();
    expect(screen.getByText('建议移除')).toBeTruthy();
    expect(screen.getByText('宠物')).toBeTruthy();
    expect(screen.getByText('近180天 0 笔 · 共 2 笔')).toBeTruthy();
    expect(screen.getAllByText('忽略')).toHaveLength(2);
    expectNoProviderNames();
  });

  it('采纳新增 / 忽略直接调用对应 mutation', () => {
    setup({ store: STORE });

    render(<CategorySuggestionsCard />);

    fireEvent.press(screen.getByText('采纳新增'));
    expect(adoptAddMutate).toHaveBeenCalledWith(ADD);

    fireEvent.press(screen.getAllByText('忽略')[0]!);
    expect(dismissMutate).toHaveBeenCalledWith(ADD.key);
  });

  it('归档移除先弹确认框，确认后走归档 mutation（不删除交易）', () => {
    setup({ store: STORE });

    render(<CategorySuggestionsCard />);

    fireEvent.press(screen.getByText('归档移除'));
    expect(adoptRemoveMutate).not.toHaveBeenCalled();
    expect(showDialogMock).toHaveBeenCalledTimes(1);
    const buttons = showDialogMock.mock.calls[0]![2] as Array<{
      text: string;
      onPress?: () => void;
    }>;
    expect(buttons.map((b) => b.text)).toContain('归档移除');
    buttons.find((b) => b.text === '归档移除')!.onPress?.();
    expect(adoptRemoveMutate).toHaveBeenCalledWith(REMOVE);
  });
});
