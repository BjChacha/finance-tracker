import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import type { Category } from '@/db/schema';

jest.mock('@/db/settings', () => ({
  getSetting: jest.fn(),
  setSetting: jest.fn(),
}));

jest.mock('@/features/llm-usage/repository', () => ({
  recordLLMUsage: jest.fn(async () => {}),
}));

type QueryChain = {
  from: (...args: unknown[]) => QueryChain;
  where: jest.Mock;
  groupBy: (...args: unknown[]) => QueryChain;
  limit: (...args: unknown[]) => QueryChain;
  then: (resolve: (rows: unknown[]) => void, reject?: (error: unknown) => void) => Promise<void>;
};

function chainable(rows: unknown[]): QueryChain {
  const chain: QueryChain = {
    from: () => chain,
    where: jest.fn(() => chain),
    groupBy: () => chain,
    limit: () => chain,
    then: (resolve, reject) => Promise.resolve(rows).then(resolve, reject),
  };
  return chain;
}

jest.mock('@/db/client', () => ({
  db: {
    select: jest.fn(),
    insert: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  sqlite: {},
}));

import { db } from '@/db/client';
import { getSetting, setSetting } from '@/db/settings';
import { ParseError } from '@/features/llm/chat';
import { recordLLMUsage } from '@/features/llm-usage/repository';
import { dayjs } from '@/lib/date';
import {
  VALID_ICON_NAMES,
  aggregateNoteClusters,
  analyzeCategorySuggestions,
  buildCategorySuggestionsRequest,
  buildCategorySuggestionsSystemPrompt,
  buildLocalCategorySuggestSnapshot,
  computeCategorySuggestionSignature,
  decodeAndGroundCategorySuggestions,
  detectOfflineRemovalCandidates,
  dismissCategorySuggestion,
  evaluateAutoSuggestionSchedule,
  loadActiveCategorySuggestions,
  mergeRemovalSuggestions,
  normalizeNotePhrase,
  readDismissedSuggestionKeys,
  readStoredCategorySuggestions,
  redactNoteForCategorySuggest,
  refreshCategorySuggestionsNow,
  removeSuggestionFromStore,
  resetCategorySuggestionsInFlight,
  resolveSafeIconName,
  runCategorySuggestionsIfNeeded,
  type CategorySuggestSnapshot,
} from '../ai-suggestions';
import {
  AUTO_SUGGESTION_INTERVAL_MS,
  CATEGORY_AI_SUGGESTIONS_KEY,
  CATEGORY_AI_SUGGESTIONS_META_KEY,
  CATEGORY_DISMISSED_SUGGESTIONS_KEY,
  MAX_DISMISSED_SUGGESTION_KEYS,
  SUGGESTION_FAILURE_BACKOFF_MS,
  addSuggestionKey,
  removeSuggestionKey,
  type CategoryAddSuggestion,
  type CategoryRemoveSuggestion,
  type CategorySuggestionsMeta,
  type CategorySuggestionsStore,
  type CategoryUsageStat,
  type RawTxNoteRow,
} from '../suggestion-types';

const selectMock = db.select as unknown as jest.Mock;
const getMock = getSetting as jest.Mock;
const setMock = setSetting as jest.Mock;
const recordUsageMock = jest.mocked(recordLLMUsage);
const dialect = new SQLiteSyncDialect();

const NOW = 1_700_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const NO_KEY = { apiKey: '', baseUrl: 'https://llm.invalid', model: 'model-x', timeoutMs: 1000 };
const WITH_KEY = {
  apiKey: 'unit-test-key',
  baseUrl: 'https://llm.invalid',
  model: 'model-x',
  timeoutMs: 1000,
};

let settingsStore: Map<string, unknown>;

function cat(overrides: Partial<Category> & { id: string; name: string }): Category {
  return {
    type: 'expense',
    icon: 'package',
    color: '#F59E0B',
    parentId: null,
    sortOrder: 0,
    isPreset: 1,
    archived: 0,
    ...overrides,
  };
}

const CAT_FOOD = cat({ id: 'cat-food', name: '餐饮', icon: 'utensils', color: '#F97316' });
const CAT_COFFEE = cat({
  id: 'cat-coffee',
  name: '咖啡',
  icon: 'coffee',
  color: '#F97316',
  parentId: 'cat-food',
  isPreset: 0,
});
const CAT_SALARY = cat({ id: 'cat-salary', name: '工资', type: 'income', icon: 'banknote' });
const CATEGORY_MAP = new Map(
  [CAT_FOOD, CAT_COFFEE, CAT_SALARY].map((item) => [item.id, item]),
);

function usage(
  overrides: Partial<CategoryUsageStat> & { id: string; name: string },
): CategoryUsageStat {
  return {
    type: 'expense',
    parentId: null,
    parentName: null,
    icon: 'package',
    color: '#F59E0B',
    isPreset: false,
    childCount: 0,
    txCount180d: 0,
    totalTxCount: 0,
    ...overrides,
  };
}

const STATS: CategoryUsageStat[] = [
  usage({
    id: 'cat-food',
    name: '餐饮',
    icon: 'utensils',
    color: '#F97316',
    isPreset: true,
    childCount: 1,
    txCount180d: 50,
    totalTxCount: 200,
  }),
  usage({
    id: 'cat-coffee',
    name: '咖啡',
    icon: 'coffee',
    parentId: 'cat-food',
    parentName: '餐饮',
    isPreset: false,
    childCount: 0,
    txCount180d: 10,
    totalTxCount: 30,
  }),
  usage({
    id: 'cat-pet',
    name: '宠物',
    icon: 'cat',
    isPreset: false,
    childCount: 0,
    txCount180d: 0,
    totalTxCount: 2,
  }),
  usage({
    id: 'cat-other',
    name: '其他支出',
    childCount: 0,
    txCount180d: 0,
    totalTxCount: 1,
  }),
  usage({
    id: 'cat-salary',
    name: '工资',
    type: 'income',
    icon: 'banknote',
    childCount: 0,
    txCount180d: 5,
    totalTxCount: 12,
  }),
  usage({
    id: 'cat-shopping',
    name: '购物',
    icon: 'shopping-bag',
    color: '#3B82F6',
    childCount: 0,
    txCount180d: 20,
    totalTxCount: 60,
  }),
];

/** 所有统计都至少近 180 天用过 → 离线移除候选为空 */
const STATS_NO_OFFLINE = STATS.map((stat) => ({
  ...stat,
  txCount180d: Math.max(1, stat.txCount180d),
}));

const SNAPSHOT: CategorySuggestSnapshot = {
  noteClusters: [
    {
      note: '瑞幸咖啡',
      count: 3,
      totalYuan: 60,
      currentCategory: '咖啡',
      parentCategory: '餐饮',
      type: 'expense',
    },
  ],
  categoryStats: STATS,
  recentTxCount: 30,
  totalLedgerTxCount: 50,
  dataSignature: 'sig-1',
};

function makeSnapshot(overrides: Partial<CategorySuggestSnapshot> = {}): CategorySuggestSnapshot {
  return { ...SNAPSHOT, ...overrides };
}

const AI_ADD = {
  name: '咖啡店',
  type: 'expense',
  parentCategoryName: '餐饮',
  icon: 'coffee',
  reason: '近90天有3笔瑞幸咖啡备注，适合单独统计',
  sampleNotes: ['瑞幸咖啡'],
  txCount: 3,
  totalYuan: 60,
};

const AI_REMOVE_SHOPPING = {
  categoryName: '购物',
  reason: '近180天使用频率偏低，可考虑合并',
  mergeTargetName: null,
};

function validAdd(name: string, extra: Record<string, unknown> = {}) {
  return {
    name,
    type: 'expense',
    parentCategoryName: null,
    icon: 'tag',
    reason: '近90天多次出现同一备注',
    sampleNotes: [name],
    txCount: 2,
    totalYuan: 10,
    ...extra,
  };
}

function decode(
  payload: unknown,
  dismissedKeys: ReadonlySet<string> = new Set(),
) {
  return decodeAndGroundCategorySuggestions(
    JSON.stringify(payload),
    STATS,
    dismissedKeys,
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  jest.clearAllMocks();
  resetCategorySuggestionsInFlight();
  settingsStore = new Map();
  getMock.mockImplementation(async (key: string) =>
    settingsStore.has(key) ? JSON.parse(JSON.stringify(settingsStore.get(key))) : null,
  );
  setMock.mockImplementation(async (key: string, value: unknown) => {
    settingsStore.set(key, JSON.parse(JSON.stringify(value)));
  });
  selectMock.mockReset().mockImplementation(() => chainable([]));
});

describe('脱敏与本地聚合', () => {
  it('脱敏手机号、固话与 >=10 位卡号/订单号，保留短数字', () => {
    expect(redactNoteForCategorySuggest('13800138000')).toBe('');
    expect(redactNoteForCategorySuggest('138-0013-8000')).toBe('');
    expect(redactNoteForCategorySuggest('010-12345678')).toBe('');
    expect(redactNoteForCategorySuggest('1234 5678 9012 3456')).toBe('');
    expect(redactNoteForCategorySuggest('订单123456789012')).toBe('订单');
    expect(redactNoteForCategorySuggest('瑞幸咖啡 13800138000 订单 123456789012 实付 25')).toBe(
      '瑞幸咖啡 订单 实付 25',
    );
    expect(redactNoteForCategorySuggest('实付 25 元，3 号线')).toBe('实付 25 元，3 号线');
    expect(redactNoteForCategorySuggest(null)).toBe('');
  });

  it('规范化备注短语：去首尾标点、折叠空白、转小写', () => {
    expect(normalizeNotePhrase('  瑞幸咖啡！  ')).toBe('瑞幸咖啡');
    expect(normalizeNotePhrase('Starbucks  Coffee')).toBe('starbucks coffee');
    expect(normalizeNotePhrase('   ')).toBe('');
    expect(normalizeNotePhrase(undefined)).toBe('');
  });

  it('按归一化短语 + 当前分类（含类型）聚合，脱敏后只输出安全字段', () => {
    const rows: RawTxNoteRow[] = [
      { type: 'expense', amountBaseCents: 1800, categoryId: 'cat-coffee', note: '瑞幸咖啡 13800138000' },
      { type: 'expense', amountBaseCents: 2000, categoryId: 'cat-coffee', note: '瑞幸咖啡' },
      { type: 'expense', amountBaseCents: 2200, categoryId: 'cat-coffee', note: ' 瑞幸咖啡！ ' },
      { type: 'expense', amountBaseCents: 3500, categoryId: 'cat-food', note: '星巴克' },
      { type: 'expense', amountBaseCents: 1000, categoryId: 'cat-food', note: '瑞幸咖啡' },
      { type: 'income', amountBaseCents: 5000, categoryId: 'cat-salary', note: '瑞幸咖啡' },
      { type: 'expense', amountBaseCents: 500, categoryId: 'cat-food', note: '' },
      { type: 'expense', amountBaseCents: 500, categoryId: 'cat-food', note: '   ' },
      { type: 'expense', amountBaseCents: 500, categoryId: 'cat-food', note: '123456789012' },
      { type: 'expense', amountBaseCents: 500, categoryId: 'cat-food', note: '88888' },
      { type: 'expense', amountBaseCents: 500, categoryId: 'cat-food', note: '---' },
    ];

    const clusters = aggregateNoteClusters(rows, CATEGORY_MAP);

    expect(clusters).toEqual([
      {
        note: '瑞幸咖啡',
        count: 3,
        totalYuan: 60,
        currentCategory: '咖啡',
        parentCategory: '餐饮',
        type: 'expense',
      },
      {
        note: '瑞幸咖啡',
        count: 1,
        totalYuan: 50,
        currentCategory: '工资',
        parentCategory: null,
        type: 'income',
      },
      {
        note: '星巴克',
        count: 1,
        totalYuan: 35,
        currentCategory: '餐饮',
        parentCategory: null,
        type: 'expense',
      },
      {
        note: '瑞幸咖啡',
        count: 1,
        totalYuan: 10,
        currentCategory: '餐饮',
        parentCategory: null,
        type: 'expense',
      },
    ]);
    expect(Object.keys(clusters[0]!).sort()).toEqual([
      'count',
      'currentCategory',
      'note',
      'parentCategory',
      'totalYuan',
      'type',
    ]);
    expect(JSON.stringify(clusters)).not.toContain('13800138000');
    expect(JSON.stringify(clusters)).not.toContain('123456789012');
  });

  it('最多保留 60 个聚类，长备注截断到 32 字', () => {
    const rows: RawTxNoteRow[] = [
      { type: 'expense', amountBaseCents: 100, categoryId: 'cat-food', note: '咖啡' },
      { type: 'expense', amountBaseCents: 100, categoryId: 'cat-food', note: '咖啡' },
      ...Array.from({ length: 65 }, (_, index) => ({
        type: 'expense' as const,
        amountBaseCents: 100,
        categoryId: 'cat-food',
        note: `备注${index + 1}`,
      })),
    ];
    const capped = aggregateNoteClusters(rows, CATEGORY_MAP, 60);
    expect(capped).toHaveLength(60);
    expect(capped[0]).toMatchObject({ note: '咖啡', count: 2, totalYuan: 2 });

    const longNote = '超级无敌长的备注文本'.repeat(6);
    const snippet = aggregateNoteClusters(
      [{ type: 'expense', amountBaseCents: 100, categoryId: 'cat-food', note: longNote }],
      CATEGORY_MAP,
    );
    expect(snippet[0]!.note).toHaveLength(32);
  });

  it('数据指纹对输入变化敏感且可复现', () => {
    const base = {
      noteClusters: SNAPSHOT.noteClusters,
      categoryStats: STATS,
      recentTxCount: 30,
    };
    const sigA = computeCategorySuggestionSignature(base);
    const sigB = computeCategorySuggestionSignature(base);
    const sigC = computeCategorySuggestionSignature({ ...base, recentTxCount: 31 });
    expect(sigA).toBe(sigB);
    expect(sigA).toMatch(/^[0-9a-f]{8}$/);
    expect(sigA).not.toBe(sigC);
  });
});

describe('离线移除候选检测', () => {
  it('总交易数 < 30 时完全不产出，>= 30 才开始给出候选', () => {
    expect(
      detectOfflineRemovalCandidates(STATS, { totalLedgerTxCount: 29 }),
    ).toEqual([]);
    const candidates = detectOfflineRemovalCandidates(STATS, {
      totalLedgerTxCount: 30,
    });
    expect(candidates.map((item) => item.categoryId)).toContain('cat-pet');
  });

  it('兜底分类无论是否闲置都受保护', () => {
    const fallbacks = ['其他', '其他支出', '其他收入', '补记漏记'].map((name, index) =>
      usage({ id: `fallback-${index}`, name, isPreset: true }),
    );
    expect(
      detectOfflineRemovalCandidates(fallbacks, { totalLedgerTxCount: 100 }),
    ).toEqual([]);
  });

  it('只保留活跃叶子且近 180 天 0 笔的分类：父分类、近期用过的均排除', () => {
    const candidates = detectOfflineRemovalCandidates(STATS, {
      totalLedgerTxCount: 50,
    });
    // 餐饮有子分类；咖啡/工资/购物近 180 天有用过；其他支出是兜底分类
    expect(candidates.map((item) => item.categoryId)).toEqual(['cat-pet']);
    expect(candidates[0]).toEqual({
      key: removeSuggestionKey('cat-pet'),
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
    });
  });

  it('优先自建、历史 0 笔、子分类，最多 3 个，并排除已忽略项', () => {
    const stats = [
      usage({ id: 'p-used', name: '交通', isPreset: true, txCount180d: 3, totalTxCount: 10 }),
      usage({
        id: 'c-sub-zero',
        name: '咖啡',
        parentId: 'p-parent',
        parentName: '餐饮',
        isPreset: false,
        txCount180d: 0,
        totalTxCount: 0,
      }),
      usage({
        id: 'c-custom-used',
        name: '宠物',
        isPreset: false,
        txCount180d: 0,
        totalTxCount: 2,
      }),
      usage({ id: 'c-preset-zero', name: '烟酒', isPreset: true }),
      usage({ id: 'c-other-zero', name: '健身', isPreset: true }),
    ];

    const top3 = detectOfflineRemovalCandidates(stats, { totalLedgerTxCount: 40 });
    expect(top3.map((item) => item.categoryId)).toEqual([
      'c-sub-zero',
      'c-custom-used',
      'c-other-zero',
    ]);
    expect(top3[0]!.reason).toBe('历史 0 笔记录，归档后更清爽');
    expect(top3[0]!.parentCategoryName).toBe('餐饮');

    const all = detectOfflineRemovalCandidates(stats, {
      totalLedgerTxCount: 40,
      maxItems: 10,
    });
    expect(all.map((item) => item.categoryId)).toEqual([
      'c-sub-zero',
      'c-custom-used',
      'c-other-zero',
      'c-preset-zero',
    ]);

    const dismissed = detectOfflineRemovalCandidates(stats, {
      totalLedgerTxCount: 40,
      dismissedKeys: new Set([removeSuggestionKey('c-sub-zero')]),
    });
    expect(dismissed.map((item) => item.categoryId)).toEqual([
      'c-custom-used',
      'c-other-zero',
      'c-preset-zero',
    ]);
  });
});

describe('Zod 解码与本地落地校验', () => {
  it('解码合法建议：落地父分类、校验图标、清洗样本备注与截断原因', () => {
    const result = decode({
      additions: [
        AI_ADD,
        {
          name: '健身',
          type: 'expense',
          parentCategoryName: '购物',
          icon: 'not-a-real-icon',
          reason: '近90天有3笔健身房备注',
          sampleNotes: ['乐刻', '健身', '私教', '会员', '续费'],
          txCount: 3,
          totalYuan: 600,
        },
        {
          name: '奖金',
          type: 'income',
          parentCategoryName: '餐饮',
          icon: 'hand-coins',
          reason: '季度奖金备注集中出现',
          sampleNotes: ['季度奖金'],
          txCount: 2,
          totalYuan: 5000,
        },
      ],
      removals: [
        {
          categoryName: '宠物',
          reason: '近180天无记录，可归档精简列表',
          mergeTargetName: '购物',
        },
      ],
    });

    expect(result.additions).toHaveLength(3);
    expect(result.additions[0]).toEqual({
      key: addSuggestionKey('咖啡店'),
      name: '咖啡店',
      type: 'expense',
      parentCategoryId: 'cat-food',
      parentCategoryName: '餐饮',
      icon: 'coffee',
      color: '#F97316',
      reason: '近90天有3笔瑞幸咖啡备注，适合单独统计',
      sampleNotes: ['瑞幸咖啡'],
      txCount: 3,
      totalYuan: 60,
      source: 'ai',
    });
    expect(result.additions[1]).toMatchObject({
      name: '健身',
      parentCategoryId: 'cat-shopping',
      parentCategoryName: '购物',
      icon: 'tag',
      sampleNotes: ['乐刻', '健身', '私教', '会员'],
    });
    // 父分类必须是同类型顶级分类：收入分类不能挂到支出分类下
    expect(result.additions[2]).toMatchObject({
      name: '奖金',
      type: 'income',
      parentCategoryId: null,
      parentCategoryName: null,
      icon: 'hand-coins',
    });
    expect(result.additions[2]!.color).toMatch(/^#[0-9A-F]{6}$/i);

    expect(result.removals).toEqual([
      {
        key: removeSuggestionKey('cat-pet'),
        categoryId: 'cat-pet',
        categoryName: '宠物',
        type: 'expense',
        parentCategoryName: null,
        icon: 'cat',
        color: '#F59E0B',
        reason: '近180天无记录，可归档精简列表',
        mergeTargetId: 'cat-shopping',
        mergeTargetName: '购物',
        txCount180d: 0,
        totalTxCount: 2,
        isPreset: false,
        source: 'ai',
      },
    ]);
  });

  it('拒绝与现有活跃分类重名（忽略大小写/空白）、已忽略与响应内重复的新增建议', () => {
    const result = decode(
      {
        additions: [
          validAdd('咖啡'),
          validAdd(' 餐饮 '),
          validAdd('工资', { type: 'income' }),
          validAdd('健身'),
          validAdd('咖啡店'),
          validAdd(' 咖啡店 '),
          validAdd('咖啡馆'),
        ],
        removals: [],
      },
      new Set([addSuggestionKey('健身')]),
    );
    expect(result.additions.map((item) => item.name)).toEqual(['咖啡店', '咖啡馆']);
  });

  it('新增分类名称必须为 2~8 字', () => {
    const result = decode({
      additions: [validAdd('一'), validAdd('一二三四五六七八九'), validAdd('咖啡店')],
      removals: [],
    });
    expect(result.additions.map((item) => item.name)).toEqual(['咖啡店']);
  });

  it('原因截断到 45 字，样本备注清洗去重并限制为 4 条；样本全失效时丢弃该建议', () => {
    const longReason =
      '这是一段超过四十五个字符的模型理由，必须被本地截断以保证界面排版稳定并且不丢失核心信息提示内容';
    const result = decode({
      additions: [
        {
          name: '咖啡店',
          type: 'expense',
          parentCategoryName: null,
          icon: 'coffee',
          reason: longReason,
          sampleNotes: ['瑞幸', '瑞幸', '   ', '13800138000', '星巴克', 'Manner', 'Costa', 'Tims'],
          txCount: 8,
          totalYuan: 100,
        },
        {
          name: '无效样本',
          type: 'expense',
          parentCategoryName: null,
          icon: 'coffee',
          reason: '样本全部被脱敏',
          sampleNotes: ['13800138000', '   '],
          txCount: 1,
          totalYuan: 10,
        },
      ],
      removals: [],
    });
    expect(result.additions).toHaveLength(1);
    expect(result.additions[0]!.reason.length).toBeLessThanOrEqual(45);
    expect(result.additions[0]!.sampleNotes).toEqual(['瑞幸', '星巴克', 'Manner', 'Costa']);
  });

  it('最多返回 3 条新增和 3 条移除', () => {
    const result = decode({
      additions: [
        validAdd('咖啡店'),
        validAdd('奶茶店'),
        validAdd('烘焙店'),
        validAdd('便利店'),
      ],
      removals: [
        { categoryName: '宠物', reason: '闲置' },
        { categoryName: '工资', reason: '不常用' },
        { categoryName: '购物', reason: '冗余' },
        { categoryName: '咖啡', reason: '可合并' },
      ],
    });
    expect(result.additions.map((item) => item.name)).toEqual(['咖啡店', '奶茶店', '烘焙店']);
    expect(result.removals.map((item) => item.categoryId)).toEqual([
      'cat-pet',
      'cat-salary',
      'cat-shopping',
    ]);
  });

  it('移除建议严格落到现有活跃、非兜底叶子分类，并附带本地真实计数', () => {
    const result = decode({
      additions: [],
      removals: [
        { categoryName: '其他支出', reason: '无用' },
        { categoryName: '餐饮', reason: '不常用' },
        { categoryName: '不存在', reason: '无用' },
        { categoryName: '宠物', reason: '近180天无记录', mergeTargetName: '购物' },
        { categoryName: ' 宠物 ', reason: '重复建议' },
        { categoryName: '工资', reason: '收入不常用', mergeTargetName: '餐饮' },
        { categoryName: '购物', reason: '消费集中', mergeTargetName: '购物' },
        { categoryName: '咖啡', reason: '二级分类也可移除', mergeTargetName: '餐饮' },
      ],
    });
    expect(result.removals.map((item) => item.categoryName)).toEqual(['宠物', '工资', '购物']);
    expect(result.removals[0]).toMatchObject({
      mergeTargetId: 'cat-shopping',
      mergeTargetName: '购物',
      txCount180d: 0,
      totalTxCount: 2,
      isPreset: false,
    });
    // 跨类型合并目标非法 → null
    expect(result.removals[1]).toMatchObject({
      categoryId: 'cat-salary',
      type: 'income',
      mergeTargetId: null,
      mergeTargetName: null,
      txCount180d: 5,
      totalTxCount: 12,
    });
    // 合并目标是自身 → null
    expect(result.removals[2]).toMatchObject({
      categoryId: 'cat-shopping',
      mergeTargetId: null,
      mergeTargetName: null,
      txCount180d: 20,
      totalTxCount: 60,
    });

    const dismissed = decode(
      { additions: [], removals: [{ categoryName: '宠物', reason: '闲置' }] },
      new Set([removeSuggestionKey('cat-pet')]),
    );
    expect(dismissed.removals).toEqual([]);
  });

  it('图标只接受已注册的 IconName 白名单，其余回退 tag', () => {
    expect(VALID_ICON_NAMES.length).toBeGreaterThan(20);
    expect(resolveSafeIconName('coffee')).toBe('coffee');
    expect(resolveSafeIconName('sparkles')).toBe('sparkles');
    expect(resolveSafeIconName('not-an-icon')).toBe('tag');
    expect(resolveSafeIconName('')).toBe('tag');
    expect(resolveSafeIconName(undefined)).toBe('tag');
    for (const name of VALID_ICON_NAMES) {
      expect(resolveSafeIconName(name)).toBe(name);
    }
  });

  it('非法 JSON、结构错误与超长响应抛 ParseError(invalid_response)', () => {
    const invalidContents = [
      'not json',
      '[]',
      '{"additions":"nope"}',
      '{"removals":"nope"}',
      '{"additions":[{"name":"咖啡店","type":"expense","reason":"r","sampleNotes":[],"txCount":1,"totalYuan":1}]}',
      '{"additions":[{"name":"咖啡店","type":"transfer","reason":"r","sampleNotes":["x"]}]}',
    ];
    for (const content of invalidContents) {
      expect(() => decodeAndGroundCategorySuggestions(content, STATS)).toThrow(ParseError);
    }
    try {
      decodeAndGroundCategorySuggestions('x'.repeat(40_000), STATS);
      throw new Error('expected to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect((error as ParseError).failure).toBe('invalid_response');
    }
  });
});

describe('提示词、请求契约与模型分析', () => {
  it('提示词与请求启用 JSON 模式并禁用 thinking，出站负载不含 ID/日期/账户/项目', () => {
    const prompt = buildCategorySuggestionsSystemPrompt();
    expect(prompt).toContain('additions');
    expect(prompt).toContain('removals');
    expect(prompt).toContain('coffee');
    expect(prompt).not.toMatch(/deepseek/i);

    const request = buildCategorySuggestionsRequest(SNAPSHOT, 'model-x');
    expect(request.model).toBe('model-x');
    expect(request.response_format).toEqual({ type: 'json_object' });
    expect(request.thinking).toEqual({ type: 'disabled' });
    expect(request.messages[0]!.role).toBe('system');
    expect(request.messages[1]!.role).toBe('user');

    const payload = JSON.parse(request.messages[1]!.content) as {
      periodDays: number;
      removalWindowDays: number;
      recentTxCount: number;
      noteClusters: unknown[];
      categories: Array<Record<string, unknown>>;
    };
    expect(payload.periodDays).toBe(90);
    expect(payload.removalWindowDays).toBe(180);
    expect(payload.recentTxCount).toBe(30);
    expect(payload.noteClusters).toEqual(SNAPSHOT.noteClusters);
    expect(payload.categories[0]).toEqual({
      name: '餐饮',
      type: 'expense',
      parentName: null,
      isPreset: true,
      childCount: 1,
      txCount180d: 50,
      totalTxCount: 200,
    });
    const serialized = request.messages[1]!.content;
    for (const stat of STATS) {
      expect(serialized).not.toContain(stat.id);
    }
    expect(serialized).not.toMatch(/202\d-\d{2}-\d{2}/);
  });

  it('未配置 key 时不发起调用，仅产出离线移除建议', async () => {
    const result = await analyzeCategorySuggestions(SNAPSHOT, { settings: NO_KEY });
    expect(result.aiUsed).toBe(false);
    expect(result.failed).toBe(false);
    expect(result.additions).toEqual([]);
    expect(result.removals).toEqual([
      expect.objectContaining({ categoryId: 'cat-pet', source: 'offline' }),
    ]);
    expect(recordUsageMock).not.toHaveBeenCalled();
  });

  it('真实 HTTP 调用：合并 AI 与离线移除，并以 category_suggest 显式记账', async () => {
    const aiContent = JSON.stringify({
      additions: [AI_ADD],
      removals: [AI_REMOVE_SHOPPING],
    });
    const http = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: aiContent } }],
        usage: { prompt_tokens: 120, completion_tokens: 40 },
      }),
    })) as unknown as typeof fetch;

    const result = await analyzeCategorySuggestions(SNAPSHOT, {
      settings: WITH_KEY,
      http,
      now: NOW,
    });

    expect(http).toHaveBeenCalledTimes(1);
    const [url, init] = (http as unknown as jest.Mock).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://llm.invalid/chat/completions');
    expect(init.method).toBe('POST');
    const body = JSON.parse(String(init.body)) as {
      thinking?: unknown;
      response_format?: unknown;
      messages: Array<{ content: string }>;
    };
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[1]!.content).not.toContain('13800138000');

    expect(result.aiUsed).toBe(true);
    expect(result.failed).toBe(false);
    expect(result.additions).toHaveLength(1);
    expect(result.additions[0]).toMatchObject({
      name: '咖啡店',
      parentCategoryId: 'cat-food',
      icon: 'coffee',
    });
    // AI 移除在前，离线移除（宠物）仍会合并进来
    expect(result.removals.map((item) => item.categoryId)).toEqual([
      'cat-shopping',
      'cat-pet',
    ]);
    expect(result.removals[0]!.source).toBe('ai');
    expect(result.removals[1]!.source).toBe('offline');

    expect(recordUsageMock).toHaveBeenCalledWith(
      'category_suggest',
      'model-x',
      { promptTokens: 120, cacheHitTokens: 0, cacheMissTokens: 120, completionTokens: 40 },
      new Date(NOW),
    );
  });

  it('网络失败、非法响应与取消都优雅降级，保留离线移除且不抛错', async () => {
    const networkDown = jest.fn(async () => {
      throw new Error('offline');
    });
    const networkResult = await analyzeCategorySuggestions(SNAPSHOT, {
      settings: WITH_KEY,
      transport: networkDown,
    });
    expect(networkResult).toMatchObject({
      aiUsed: false,
      failed: true,
      failure: 'network',
      additions: [],
    });
    expect(networkResult.removals.map((item) => item.categoryId)).toEqual(['cat-pet']);

    const badTransport = jest.fn(async () => ({
      choices: [{ message: { content: 'not-json' } }],
    }));
    const badResult = await analyzeCategorySuggestions(SNAPSHOT, {
      settings: WITH_KEY,
      transport: badTransport,
    });
    expect(badResult).toMatchObject({
      aiUsed: false,
      failed: true,
      failure: 'invalid_response',
      additions: [],
    });
    expect(badResult.removals.map((item) => item.categoryId)).toEqual(['cat-pet']);

    const emptyTransport = jest.fn(async () => ({}));
    const emptyResult = await analyzeCategorySuggestions(SNAPSHOT, {
      settings: WITH_KEY,
      transport: emptyTransport,
    });
    expect(emptyResult.failure).toBe('invalid_response');

    const abortedTransport = jest.fn(async () => {
      const error = new Error('cancelled');
      error.name = 'AbortError';
      throw error;
    });
    const abortedResult = await analyzeCategorySuggestions(SNAPSHOT, {
      settings: WITH_KEY,
      transport: abortedTransport,
    });
    expect(abortedResult.failure).toBe('aborted');
  });

  it('没有脱敏备注聚类时不发起网络调用', async () => {
    const transport = jest.fn();
    const result = await analyzeCategorySuggestions(
      makeSnapshot({ noteClusters: [] }),
      { settings: WITH_KEY, transport },
    );
    expect(transport).not.toHaveBeenCalled();
    expect(result.aiUsed).toBe(false);
    expect(result.failed).toBe(false);
    expect(result.removals.map((item) => item.categoryId)).toEqual(['cat-pet']);
  });

  it('合并移除建议：按分类去重、AI 优先并封顶', () => {
    const mk = (id: string, source: 'ai' | 'offline'): CategoryRemoveSuggestion => ({
      key: `remove:${id}`,
      categoryId: id,
      categoryName: id,
      type: 'expense',
      parentCategoryName: null,
      icon: 'tag',
      color: '#F59E0B',
      reason: 'r',
      mergeTargetId: null,
      mergeTargetName: null,
      txCount180d: 0,
      totalTxCount: 0,
      isPreset: false,
      source,
    });
    const merged = mergeRemovalSuggestions(
      [mk('a', 'ai'), mk('b', 'ai')],
      [mk('b', 'offline'), mk('c', 'offline'), mk('d', 'offline')],
    );
    expect(merged.map((item) => item.categoryId)).toEqual(['a', 'b', 'c']);
    expect(merged[1]!.source).toBe('ai');
    expect(mergeRemovalSuggestions([mk('a', 'ai')], [mk('b', 'offline')], 1)).toHaveLength(1);
  });
});

describe('本地 DB 快照构建', () => {
  it('只聚合近 90 天收支交易，统计 180 天/累计使用次数，并生成数据指纹', async () => {
    const today = '2026-10-10';
    const activeCategories = [CAT_FOOD, CAT_COFFEE, CAT_SALARY];
    const recentRows = [
      { type: 'expense', amountBaseCents: 1800, categoryId: 'cat-coffee', note: '瑞幸咖啡 13800138000' },
      { type: 'expense', amountBaseCents: 2000, categoryId: 'cat-coffee', note: '瑞幸咖啡' },
      { type: 'income', amountBaseCents: 500000, categoryId: 'cat-salary', note: '八月工资' },
    ];
    const counts180d = [
      { categoryId: 'cat-coffee', cnt: 3 },
      { categoryId: 'cat-food', cnt: 0 },
    ];
    const countsAll = [
      { categoryId: null, cnt: 30 },
      { categoryId: 'cat-coffee', cnt: 7 },
      { categoryId: 'cat-food', cnt: 2 },
      { categoryId: 'cat-salary', cnt: 1 },
    ];

    const chains: QueryChain[] = [];
    for (const rows of [activeCategories, recentRows, counts180d, countsAll]) {
      const chain = chainable(rows);
      chains.push(chain);
      selectMock.mockImplementationOnce(() => chain);
    }

    const snapshot = await buildLocalCategorySuggestSnapshot(today);

    expect(snapshot.recentTxCount).toBe(3);
    expect(snapshot.totalLedgerTxCount).toBe(40);
    expect(snapshot.noteClusters).toEqual([
      {
        note: '瑞幸咖啡',
        count: 2,
        totalYuan: 38,
        currentCategory: '咖啡',
        parentCategory: '餐饮',
        type: 'expense',
      },
      {
        note: '八月工资',
        count: 1,
        totalYuan: 5000,
        currentCategory: '工资',
        parentCategory: null,
        type: 'income',
      },
    ]);
    expect(snapshot.categoryStats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'cat-food',
          childCount: 1,
          isPreset: true,
          txCount180d: 0,
          totalTxCount: 2,
        }),
        expect.objectContaining({
          id: 'cat-coffee',
          parentId: 'cat-food',
          parentName: '餐饮',
          childCount: 0,
          txCount180d: 3,
          totalTxCount: 7,
        }),
        expect.objectContaining({
          id: 'cat-salary',
          type: 'income',
          txCount180d: 0,
          totalTxCount: 1,
        }),
      ]),
    );
    expect(snapshot.dataSignature).toMatch(/^[0-9a-f]{8}$/);

    const since90d = dayjs(today).subtract(89, 'day').format('YYYY-MM-DD');
    const since180d = dayjs(today).subtract(179, 'day').format('YYYY-MM-DD');
    const recentWhere = dialect.sqlToQuery(chains[1]!.where.mock.calls[0]![0]);
    expect(recentWhere.params).toContain('expense');
    expect(recentWhere.params).toContain('income');
    expect(recentWhere.params).not.toContain('transfer');
    expect(recentWhere.params).toContain(since90d);
    expect(recentWhere.params).toContain(today);
    const usageWhere = dialect.sqlToQuery(chains[2]!.where.mock.calls[0]![0]);
    expect(usageWhere.params).toContain(since180d);
    expect(usageWhere.params).toContain(today);
  });
});

describe('自动调度节流：14 天周期、24h 失败退避、>=20 笔与数据指纹', () => {
  const meta = (overrides: Partial<CategorySuggestionsMeta> = {}): CategorySuggestionsMeta => ({
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    ...overrides,
  });
  const store = (
    overrides: Partial<CategorySuggestionsStore> = {},
  ): CategorySuggestionsStore => ({
    generatedAt: NOW - 30 * DAY_MS,
    dataSignature: 'sig-old',
    periodDays: 90,
    additions: [],
    removals: [],
    ...overrides,
  });

  it('从未运行过且数据充足时运行', () => {
    expect(
      evaluateAutoSuggestionSchedule({
        now: NOW,
        meta: meta(),
        stored: null,
        recentTxCount: 20,
        nextSignature: 'sig-new',
      }),
    ).toBe('run');
  });

  it('14 天内不重复自动运行；满 14 天后才允许', () => {
    expect(
      evaluateAutoSuggestionSchedule({
        now: NOW,
        meta: meta(),
        stored: store({ generatedAt: NOW - AUTO_SUGGESTION_INTERVAL_MS + 1 }),
        recentTxCount: 50,
        nextSignature: 'sig-new',
      }),
    ).toBe('throttled');
    expect(
      evaluateAutoSuggestionSchedule({
        now: NOW,
        meta: meta(),
        stored: store({ generatedAt: NOW - AUTO_SUGGESTION_INTERVAL_MS }),
        recentTxCount: 50,
        nextSignature: 'sig-new',
      }),
    ).toBe('run');
  });

  it('失败后 24 小时内退避，满 24 小时才允许重试', () => {
    expect(
      evaluateAutoSuggestionSchedule({
        now: NOW,
        meta: meta({ lastFailureAt: NOW - SUGGESTION_FAILURE_BACKOFF_MS + 1 }),
        stored: null,
        recentTxCount: 50,
        nextSignature: 'sig-new',
      }),
    ).toBe('backoff');
    expect(
      evaluateAutoSuggestionSchedule({
        now: NOW,
        meta: meta({ lastFailureAt: NOW - SUGGESTION_FAILURE_BACKOFF_MS }),
        stored: null,
        recentTxCount: 50,
        nextSignature: 'sig-new',
      }),
    ).toBe('run');
  });

  it('近 90 天不足 20 笔交易时跳过', () => {
    expect(
      evaluateAutoSuggestionSchedule({
        now: NOW,
        meta: meta(),
        stored: null,
        recentTxCount: 19,
        nextSignature: 'sig-new',
      }),
    ).toBe('insufficient_data');
  });

  it('数据指纹未变化时跳过，变化后重跑', () => {
    const base = {
      now: NOW,
      meta: meta(),
      stored: store({ dataSignature: 'sig-same' }),
      recentTxCount: 50,
    };
    expect(evaluateAutoSuggestionSchedule({ ...base, nextSignature: 'sig-same' })).toBe(
      'unchanged',
    );
    expect(evaluateAutoSuggestionSchedule({ ...base, nextSignature: 'sig-diff' })).toBe(
      'run',
    );
  });

  it('失败退避优先于 14 天节流', () => {
    expect(
      evaluateAutoSuggestionSchedule({
        now: NOW,
        meta: meta({ lastFailureAt: NOW - 1000 }),
        stored: store({ generatedAt: NOW - 1000 }),
      }),
    ).toBe('backoff');
  });
});

describe('runCategorySuggestionsIfNeeded 与手动刷新', () => {
  it('首次自动运行保存存档与元数据；14 天内再次自动运行被跳过', async () => {
    const first = await runCategorySuggestionsIfNeeded({
      now: NOW,
      snapshot: makeSnapshot(),
      settings: NO_KEY,
    });
    expect(first).toMatchObject({
      ran: true,
      updated: true,
      aiUsed: false,
      offlineOnly: true,
      failed: false,
    });
    expect(setMock).toHaveBeenCalledWith(
      CATEGORY_AI_SUGGESTIONS_KEY,
      expect.objectContaining({
        generatedAt: NOW,
        dataSignature: 'sig-1',
        periodDays: 90,
        additions: [],
      }),
    );
    const saved = settingsStore.get(CATEGORY_AI_SUGGESTIONS_KEY) as CategorySuggestionsStore;
    expect(saved.removals.map((item) => item.categoryId)).toEqual(['cat-pet']);
    expect(settingsStore.get(CATEGORY_AI_SUGGESTIONS_META_KEY)).toEqual({
      lastAttemptAt: NOW,
      lastSuccessAt: NOW,
      lastFailureAt: null,
    });

    setMock.mockClear();
    const transport = jest.fn();
    const second = await runCategorySuggestionsIfNeeded({
      now: NOW + DAY_MS,
      snapshot: makeSnapshot({ dataSignature: 'sig-2' }),
      settings: WITH_KEY,
      transport,
    });
    expect(second).toMatchObject({ ran: false, updated: false, skippedReason: 'throttled' });
    expect(transport).not.toHaveBeenCalled();
    expect(setMock).not.toHaveBeenCalled();
  });

  it('满 14 天后：指纹未变仍跳过，指纹变化才再次运行', async () => {
    const oldGeneratedAt = NOW - AUTO_SUGGESTION_INTERVAL_MS - DAY_MS;
    settingsStore.set(
      CATEGORY_AI_SUGGESTIONS_KEY,
      {
        generatedAt: oldGeneratedAt,
        dataSignature: 'sig-same',
        periodDays: 90,
        additions: [],
        removals: [],
      } satisfies CategorySuggestionsStore,
    );
    settingsStore.set(CATEGORY_AI_SUGGESTIONS_META_KEY, {
      lastAttemptAt: oldGeneratedAt,
      lastSuccessAt: oldGeneratedAt,
      lastFailureAt: null,
    } satisfies CategorySuggestionsMeta);

    const unchanged = await runCategorySuggestionsIfNeeded({
      now: NOW,
      snapshot: makeSnapshot({ dataSignature: 'sig-same' }),
      settings: NO_KEY,
    });
    expect(unchanged).toMatchObject({ ran: false, updated: false, skippedReason: 'unchanged' });

    const changed = await runCategorySuggestionsIfNeeded({
      now: NOW,
      snapshot: makeSnapshot({ dataSignature: 'sig-changed' }),
      settings: NO_KEY,
    });
    expect(changed).toMatchObject({ ran: true, updated: true });
    expect(settingsStore.get(CATEGORY_AI_SUGGESTIONS_KEY)).toMatchObject({
      generatedAt: NOW,
      dataSignature: 'sig-changed',
      periodDays: 90,
    });
  });

  it('近 90 天不足 20 笔自动跳过，手动刷新仍可分析', async () => {
    const auto = await runCategorySuggestionsIfNeeded({
      now: NOW,
      snapshot: makeSnapshot({ recentTxCount: 19 }),
      settings: NO_KEY,
    });
    expect(auto).toMatchObject({ ran: false, updated: false, skippedReason: 'insufficient_data' });
    expect(setMock).not.toHaveBeenCalled();

    const manual = await refreshCategorySuggestionsNow({
      now: NOW,
      snapshot: makeSnapshot({ recentTxCount: 19 }),
      settings: NO_KEY,
    });
    expect(manual).toMatchObject({ ran: true, updated: true, aiUsed: false, failed: false });
    expect(settingsStore.get(CATEGORY_AI_SUGGESTIONS_KEY)).toMatchObject({
      generatedAt: NOW,
      periodDays: 90,
    });
  });

  it('失败写入 24h 退避并保留旧的新增建议；退避结束后可重试', async () => {
    const oldGeneratedAt = NOW - 20 * DAY_MS;
    const existingAdd: CategoryAddSuggestion = {
      key: addSuggestionKey('咖啡店'),
      name: '咖啡店',
      type: 'expense',
      parentCategoryId: 'cat-food',
      parentCategoryName: '餐饮',
      icon: 'coffee',
      color: '#F97316',
      reason: '近90天有3笔瑞幸咖啡备注',
      sampleNotes: ['瑞幸咖啡'],
      txCount: 3,
      totalYuan: 60,
      source: 'ai',
    };
    settingsStore.set(CATEGORY_AI_SUGGESTIONS_KEY, {
      generatedAt: oldGeneratedAt,
      dataSignature: 'sig-old',
      periodDays: 90,
      additions: [existingAdd],
      removals: [],
    } satisfies CategorySuggestionsStore);
    settingsStore.set(CATEGORY_AI_SUGGESTIONS_META_KEY, {
      lastAttemptAt: oldGeneratedAt,
      lastSuccessAt: oldGeneratedAt,
      lastFailureAt: null,
    } satisfies CategorySuggestionsMeta);

    const failingTransport = jest.fn(async () => {
      throw new Error('offline');
    });
    const failed = await runCategorySuggestionsIfNeeded({
      now: NOW,
      snapshot: makeSnapshot({ categoryStats: STATS_NO_OFFLINE, dataSignature: 'sig-new' }),
      settings: WITH_KEY,
      transport: failingTransport,
    });
    expect(failed).toMatchObject({ ran: true, updated: false, failed: true, aiUsed: false });
    expect(failed.store?.additions).toEqual([existingAdd]);
    expect(settingsStore.get(CATEGORY_AI_SUGGESTIONS_META_KEY)).toEqual({
      lastAttemptAt: NOW,
      lastSuccessAt: oldGeneratedAt,
      lastFailureAt: NOW,
    });

    const retryTransport = jest.fn(async () => ({
      choices: [{ message: { content: '{"additions":[],"removals":[]}' } }],
    }));
    const backedOff = await runCategorySuggestionsIfNeeded({
      now: NOW + 60 * 60 * 1000,
      snapshot: makeSnapshot({ categoryStats: STATS_NO_OFFLINE, dataSignature: 'sig-new' }),
      settings: WITH_KEY,
      transport: retryTransport,
    });
    expect(backedOff).toMatchObject({ ran: false, updated: false, skippedReason: 'backoff' });
    expect(retryTransport).not.toHaveBeenCalled();

    const retryAfter24h = NOW + SUGGESTION_FAILURE_BACKOFF_MS + 1;
    const retried = await runCategorySuggestionsIfNeeded({
      now: retryAfter24h,
      snapshot: makeSnapshot({ categoryStats: STATS_NO_OFFLINE, dataSignature: 'sig-new' }),
      settings: WITH_KEY,
      transport: retryTransport,
    });
    expect(retried).toMatchObject({ ran: true, updated: true, aiUsed: true, failed: false });
    expect(settingsStore.get(CATEGORY_AI_SUGGESTIONS_KEY)).toMatchObject({
      generatedAt: retryAfter24h,
      dataSignature: 'sig-new',
      additions: [],
      removals: [],
    });
    expect(settingsStore.get(CATEGORY_AI_SUGGESTIONS_META_KEY)).toEqual({
      lastAttemptAt: retryAfter24h,
      lastSuccessAt: retryAfter24h,
      lastFailureAt: null,
    });
  });

  it('失败但仍能算出离线移除时保存离线结果，并保留旧的新增建议', async () => {
    const oldGeneratedAt = NOW - 20 * DAY_MS;
    const existingAdd: CategoryAddSuggestion = {
      key: addSuggestionKey('咖啡店'),
      name: '咖啡店',
      type: 'expense',
      parentCategoryId: null,
      parentCategoryName: null,
      icon: 'coffee',
      color: '#F97316',
      reason: '旧建议',
      sampleNotes: ['瑞幸'],
      txCount: 2,
      totalYuan: 20,
      source: 'ai',
    };
    settingsStore.set(CATEGORY_AI_SUGGESTIONS_KEY, {
      generatedAt: oldGeneratedAt,
      dataSignature: 'sig-old',
      periodDays: 90,
      additions: [existingAdd],
      removals: [],
    } satisfies CategorySuggestionsStore);
    settingsStore.set(CATEGORY_AI_SUGGESTIONS_META_KEY, {
      lastAttemptAt: oldGeneratedAt,
      lastSuccessAt: oldGeneratedAt,
      lastFailureAt: null,
    } satisfies CategorySuggestionsMeta);

    const failingTransport = jest.fn(async () => {
      throw new Error('offline');
    });
    const result = await runCategorySuggestionsIfNeeded({
      now: NOW,
      snapshot: makeSnapshot({ dataSignature: 'sig-new' }),
      settings: WITH_KEY,
      transport: failingTransport,
    });
    expect(result).toMatchObject({ ran: true, updated: true, failed: true, aiUsed: false });
    const saved = settingsStore.get(CATEGORY_AI_SUGGESTIONS_KEY) as CategorySuggestionsStore;
    expect(saved.additions).toEqual([existingAdd]);
    expect(saved.removals.map((item) => item.categoryId)).toEqual(['cat-pet']);
    expect(saved.removals[0]!.source).toBe('offline');
    expect(saved.generatedAt).toBe(oldGeneratedAt);
  });

  it('单飞互斥：运行期间再次自动触发直接跳过，结束后释放', async () => {
    const pending = deferred<unknown>();
    const transport = jest.fn(() => pending.promise);
    const firstPromise = runCategorySuggestionsIfNeeded({
      now: NOW,
      snapshot: makeSnapshot({ dataSignature: 'sig-flight' }),
      settings: WITH_KEY,
      transport,
    });
    const second = await runCategorySuggestionsIfNeeded({
      now: NOW,
      snapshot: makeSnapshot({ dataSignature: 'sig-flight-2' }),
      settings: WITH_KEY,
      transport: jest.fn(),
    });
    expect(second).toMatchObject({ ran: false, updated: false, skippedReason: 'in_flight' });
    // 等待首个任务推进到传输层调用
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(transport).toHaveBeenCalledTimes(1);

    pending.resolve({
      choices: [{ message: { content: '{"additions":[],"removals":[]}' } }],
    });
    const first = await firstPromise;
    expect(first).toMatchObject({ ran: true, updated: true, aiUsed: true, failed: false });

    const freshTransport = jest.fn(async () => ({
      choices: [{ message: { content: '{"additions":[],"removals":[]}' } }],
    }));
    const third = await runCategorySuggestionsIfNeeded({
      force: true,
      now: NOW,
      snapshot: makeSnapshot({ dataSignature: 'sig-flight-3' }),
      settings: WITH_KEY,
      transport: freshTransport,
    });
    expect(third).toMatchObject({ ran: true, updated: true, aiUsed: true, failed: false });
    expect(freshTransport).toHaveBeenCalledTimes(1);
  });

  it('手动刷新提示文案不包含模型服务商名', async () => {
    const noKey = await refreshCategorySuggestionsNow({
      now: NOW,
      snapshot: makeSnapshot(),
      settings: NO_KEY,
    });
    expect(noKey.notice).toBe('当前未启用智能服务，已为你完成本地闲置分类体检。');

    const noKeyNoRemovals = await refreshCategorySuggestionsNow({
      now: NOW,
      snapshot: makeSnapshot({ categoryStats: STATS_NO_OFFLINE }),
      settings: NO_KEY,
    });
    expect(noKeyNoRemovals.notice).toBe('当前未启用智能服务，且暂未发现需要精简的闲置分类。');

    const offlineWithKey = await refreshCategorySuggestionsNow({
      now: NOW,
      snapshot: makeSnapshot(),
      settings: WITH_KEY,
      transport: jest.fn(async () => {
        throw new Error('offline');
      }),
    });
    expect(offlineWithKey.notice).toBe('云端分析暂不可用，已先为你完成本地闲置分类体检。');

    const clean = await refreshCategorySuggestionsNow({
      now: NOW,
      snapshot: makeSnapshot({ categoryStats: STATS_NO_OFFLINE }),
      settings: WITH_KEY,
      transport: jest.fn(async () => ({
        choices: [{ message: { content: '{"additions":[],"removals":[]}' } }],
      })),
    });
    expect(clean.notice).toBe('近期分类结构很清晰，暂未发现需要调整的项目。');

    for (const notice of [
      noKey.notice,
      noKeyNoRemovals.notice,
      offlineWithKey.notice,
      clean.notice,
    ]) {
      expect(notice).not.toMatch(/deepseek|openai|gpt|claude|gemini/i);
    }
  });
});

describe('忽略与存储持久化', () => {
  it('忽略键写入 settings、去重并封顶 200 条', async () => {
    await dismissCategorySuggestion('add:咖啡');
    await dismissCategorySuggestion('add:咖啡');
    expect(setMock).toHaveBeenLastCalledWith(CATEGORY_DISMISSED_SUGGESTIONS_KEY, ['add:咖啡']);
    expect([...(await readDismissedSuggestionKeys())]).toEqual(['add:咖啡']);

    for (let index = 0; index < MAX_DISMISSED_SUGGESTION_KEYS + 5; index++) {
      await dismissCategorySuggestion(`add:项${index}`);
    }
    const saved = settingsStore.get(CATEGORY_DISMISSED_SUGGESTIONS_KEY) as string[];
    expect(saved).toHaveLength(MAX_DISMISSED_SUGGESTION_KEYS);
    expect(saved[saved.length - 1]).toBe(`add:项${MAX_DISMISSED_SUGGESTION_KEYS + 4}`);
    expect(saved).not.toContain('add:项0');
  });

  it('已忽略列表损坏时容错为空集合', async () => {
    getMock.mockImplementationOnce(async () => 'not-an-array');
    expect((await readDismissedSuggestionKeys()).size).toBe(0);
  });

  it('采纳或忽略后可从存档中移除单条建议', async () => {
    const addA = { key: 'add:咖啡店', name: '咖啡店' } as CategoryAddSuggestion;
    const addB = { key: 'add:奶茶店', name: '奶茶店' } as CategoryAddSuggestion;
    const removeA = { key: 'remove:cat-pet', categoryId: 'cat-pet' } as CategoryRemoveSuggestion;
    settingsStore.set(CATEGORY_AI_SUGGESTIONS_KEY, {
      generatedAt: 1,
      dataSignature: 'sig',
      periodDays: 90,
      additions: [addA, addB],
      removals: [removeA],
    } satisfies CategorySuggestionsStore);

    await removeSuggestionFromStore('add:咖啡店');
    let saved = settingsStore.get(CATEGORY_AI_SUGGESTIONS_KEY) as CategorySuggestionsStore;
    expect(saved.additions.map((item) => item.key)).toEqual(['add:奶茶店']);
    expect(saved.removals.map((item) => item.key)).toEqual(['remove:cat-pet']);

    await removeSuggestionFromStore('remove:cat-pet');
    saved = settingsStore.get(CATEGORY_AI_SUGGESTIONS_KEY) as CategorySuggestionsStore;
    expect(saved.removals).toEqual([]);

    settingsStore.delete(CATEGORY_AI_SUGGESTIONS_KEY);
    setMock.mockClear();
    await removeSuggestionFromStore('add:不存在');
    expect(setMock).not.toHaveBeenCalled();
  });

  it('读取存档对损坏结构返回 null', async () => {
    getMock.mockResolvedValueOnce({ foo: 1 });
    expect(await readStoredCategorySuggestions()).toBeNull();
    getMock.mockResolvedValueOnce({ additions: 'nope', removals: [] });
    expect(await readStoredCategorySuggestions()).toBeNull();
  });

  it('读取有效建议时实时过滤已忽略、已采纳、已归档、已变父分类与兜底分类', async () => {
    const baseAdd: CategoryAddSuggestion = {
      key: 'add:咖啡店',
      name: '咖啡店',
      type: 'expense',
      parentCategoryId: 'cat-food',
      parentCategoryName: '餐饮',
      icon: 'coffee',
      color: '#F97316',
      reason: '近90天有3笔备注',
      sampleNotes: ['瑞幸咖啡'],
      txCount: 3,
      totalYuan: 60,
      source: 'ai',
    };
    const baseRemove: CategoryRemoveSuggestion = {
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
    settingsStore.set(CATEGORY_AI_SUGGESTIONS_KEY, {
      generatedAt: 123,
      dataSignature: 'sig',
      periodDays: 90,
      additions: [
        baseAdd,
        { ...baseAdd, key: 'add:已被采纳', name: '已被采纳' },
        { ...baseAdd, key: 'add:忽略项', name: '忽略项' },
        {
          ...baseAdd,
          key: 'add:孤儿父类',
          name: '孤儿父类',
          parentCategoryId: 'cat-gone',
          parentCategoryName: '已归档父类',
        },
      ],
      removals: [
        baseRemove,
        { ...baseRemove, key: 'remove:cat-gone', categoryId: 'cat-gone', categoryName: '旧分类' },
        { ...baseRemove, key: 'remove:cat-parent', categoryId: 'cat-parent', categoryName: '餐饮' },
        { ...baseRemove, key: 'remove:cat-fallback', categoryId: 'cat-fallback', categoryName: '其他支出' },
        { ...baseRemove, key: 'remove:cat-dismissed', categoryId: 'cat-dismissed', categoryName: '旅行' },
      ],
    } satisfies CategorySuggestionsStore);
    settingsStore.set(CATEGORY_DISMISSED_SUGGESTIONS_KEY, [
      'add:忽略项',
      'remove:cat-dismissed',
    ]);
    selectMock.mockImplementationOnce(() =>
      chainable([
        cat({ id: 'cat-pet', name: '宠物', icon: 'cat' }),
        cat({ id: 'cat-parent', name: '餐饮', icon: 'utensils' }),
        cat({ id: 'cat-child', name: '咖啡', parentId: 'cat-parent', icon: 'coffee' }),
        cat({ id: 'cat-fallback', name: '其他支出' }),
        cat({ id: 'cat-adopted', name: '已被采纳' }),
        cat({ id: 'cat-dismissed', name: '旅行' }),
      ]),
    );

    const active = await loadActiveCategorySuggestions();

    expect(active?.additions.map((item) => item.name)).toEqual(['咖啡店', '孤儿父类']);
    expect(active?.additions[1]).toMatchObject({
      parentCategoryId: null,
      parentCategoryName: null,
    });
    expect(active?.removals.map((item) => item.categoryId)).toEqual(['cat-pet']);
  });

  it('没有存档时直接返回 null，不查询分类表', async () => {
    const result = await loadActiveCategorySuggestions();
    expect(result).toBeNull();
    expect(selectMock).not.toHaveBeenCalled();
  });
});
