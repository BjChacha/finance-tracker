import {
  backupUpgraders,
  runUpgradeChain,
  type BackupUpgrader,
  type RawBackupPayload,
} from '../upgraders';

/** 构造 vN 假备份 */
function payloadAt(version: number, extra: Record<string, unknown> = {}): RawBackupPayload {
  return { format: 'finance-tracker-backup', schemaVersion: version, ...extra };
}

describe('runUpgradeChain', () => {
  it('目标版本等于当前版本时原样返回，不调用任何 upgrader', () => {
    const spy = jest.fn();
    const input = payloadAt(4);
    const out = runUpgradeChain(input, 4, 4, { 4: spy as unknown as BackupUpgrader });
    expect(out).toBe(input);
    expect(spy).not.toHaveBeenCalled();
  });

  it('v0 → v2 逐级调用 upgrader，顺序为 0 → 1', () => {
    const calls: number[] = [];
    const upgraders: Record<number, BackupUpgrader> = {
      0: (p) => {
        calls.push(0);
        return { ...p, schemaVersion: 1, step0: true };
      },
      1: (p) => {
        calls.push(1);
        return { ...p, schemaVersion: 2, step1: true };
      },
    };
    const out = runUpgradeChain(payloadAt(0), 0, 2, upgraders);
    expect(calls).toEqual([0, 1]);
    expect(out.schemaVersion).toBe(2);
    expect(out.step0).toBe(true);
    expect(out.step1).toBe(true);
  });

  it('后级 upgrader 收到前级的输出（链式传递）', () => {
    const upgraders: Record<number, BackupUpgrader> = {
      1: (p) => ({ ...p, schemaVersion: 2, marks: ['v1'] }),
      2: (p) => ({
        ...p,
        schemaVersion: 3,
        marks: [...(p.marks as string[]), 'v2'],
      }),
    };
    const out = runUpgradeChain(payloadAt(1), 1, 3, upgraders);
    expect(out.marks).toEqual(['v1', 'v2']);
  });

  it('缺失中间某级 upgrader 时抛错并指明版本', () => {
    const upgraders: Record<number, BackupUpgrader> = {
      1: (p) => ({ ...p, schemaVersion: 2 }),
      // 缺 2 → 3
    };
    expect(() => runUpgradeChain(payloadAt(1), 1, 3, upgraders)).toThrow('v2 → v3');
  });
});

describe('backupUpgraders[1]（v1 → v2 多币种回填）', () => {
  const upgrade = backupUpgraders[1]!;

  it('transactions 补 currency/exchangeRate/amountBaseCents；转账 toAmount=amount', () => {
    const out = upgrade({
      ...payloadAt(1),
      data: {
        accounts: [{ id: 'a', amount: 1 }],
        transactions: [
          { id: 't1', type: 'expense', amount: 1250 },
          { id: 't2', type: 'transfer', amount: 5000 },
        ],
      },
    }) as RawBackupPayload & { data: { transactions: Record<string, unknown>[] } };
    expect(out.schemaVersion).toBe(2);
    const [exp, trf] = out.data.transactions;
    expect(exp).toMatchObject({
      currency: 'CNY',
      exchangeRate: 1_000_000,
      amountBaseCents: 1250,
      toAmount: null,
    });
    expect(trf).toMatchObject({
      currency: 'CNY',
      exchangeRate: 1_000_000,
      amountBaseCents: 5000,
      toAmount: 5000,
    });
  });

  it('accounts 补 rateToBase=1e6', () => {
    const out = upgrade({
      ...payloadAt(1),
      data: { accounts: [{ id: 'a', currency: 'CNY' }], transactions: [] },
    }) as RawBackupPayload & { data: { accounts: Record<string, unknown>[] } };
    expect(out.data.accounts[0]).toMatchObject({ rateToBase: 1_000_000 });
  });

  it('缺 data / 空数组时不抛错', () => {
    expect(() => upgrade(payloadAt(1))).not.toThrow();
  });
});

describe('backupUpgraders[2]（v2 → v3 项目机制）', () => {
  const upgrade = backupUpgraders[2]!;

  it('transactions 补 projectId=null；新增空 projects；升到 v3', () => {
    const out = upgrade({
      ...payloadAt(2),
      data: {
        transactions: [
          { id: 't1', type: 'expense', amount: 1250 },
          { id: 't2', type: 'transfer', amount: 5000 },
        ],
      },
    }) as RawBackupPayload & {
      data: { transactions: Record<string, unknown>[]; projects: unknown[] };
    };
    expect(out.schemaVersion).toBe(3);
    expect(out.data.projects).toEqual([]);
    expect(out.data.transactions.every((t) => t.projectId === null)).toBe(true);
  });

  it('保留 transactions 上既有字段', () => {
    const out = upgrade({
      ...payloadAt(2),
      data: { transactions: [{ id: 't1', type: 'expense', amount: 1250, note: '午餐' }] },
    }) as RawBackupPayload & { data: { transactions: Record<string, unknown>[] } };
    expect(out.data.transactions[0]).toMatchObject({ id: 't1', note: '午餐', projectId: null });
  });

  it('缺 data / 空数组时不抛错', () => {
    expect(() => upgrade(payloadAt(2))).not.toThrow();
  });
});

describe('backupUpgraders[3] (v3 -> v4 account types)', () => {
  const upgrade = backupUpgraders[3]!;

  it('normalizes legacy and unknown account types', () => {
    const out = upgrade({
      ...payloadAt(3),
      data: {
        accounts: [
          { id: 'cash', type: 'cash' },
          { id: 'bank', type: 'bank' },
          { id: 'credit', type: 'credit' },
          { id: 'alipay', type: 'alipay' },
          { id: 'wechat', type: 'wechat' },
          { id: 'other', type: 'other' },
          { id: 'unknown', type: 'future_type' },
        ],
        transactions: [{ id: 'tx-1' }],
      },
    }) as RawBackupPayload & {
      data: { accounts: Record<string, unknown>[]; transactions: Record<string, unknown>[] };
    };

    expect(out.schemaVersion).toBe(4);
    expect(out.data.accounts.map((account) => account.type)).toEqual([
      'cash',
      'bank',
      'credit_card',
      'other',
      'other',
      'other',
      'other',
    ]);
    expect(out.data.transactions).toEqual([{ id: 'tx-1' }]);
  });

  it('preserves current account types and account fields', () => {
    const out = upgrade({
      ...payloadAt(3),
      data: {
        accounts: [
          { id: 'wallet', name: 'Wallet', type: 'digital_wallet', initialBalance: 100 },
          { id: 'transit', name: 'Transit', type: 'stored_value_card', initialBalance: 200 },
          { id: 'credit', name: 'Credit', type: 'online_credit', initialBalance: -300 },
        ],
      },
    }) as RawBackupPayload & { data: { accounts: Record<string, unknown>[] } };

    expect(out.data.accounts).toEqual([
      { id: 'wallet', name: 'Wallet', type: 'digital_wallet', initialBalance: 100 },
      { id: 'transit', name: 'Transit', type: 'stored_value_card', initialBalance: 200 },
      { id: 'credit', name: 'Credit', type: 'online_credit', initialBalance: -300 },
    ]);
  });

  it('supports the complete v1 -> v4 upgrade chain', () => {
    const out = runUpgradeChain(
      {
        ...payloadAt(1),
        data: {
          accounts: [{ id: 'account', type: 'credit', currency: 'CNY' }],
          transactions: [{ id: 'tx', type: 'expense', amount: 1250 }],
        },
      },
      1,
      4,
    ) as RawBackupPayload & {
      data: {
        accounts: Record<string, unknown>[];
        transactions: Record<string, unknown>[];
        projects: unknown[];
      };
    };

    expect(out.schemaVersion).toBe(4);
    expect(out.data.accounts[0]).toMatchObject({
      type: 'credit_card',
      rateToBase: 1_000_000,
    });
    expect(out.data.transactions[0]).toMatchObject({
      currency: 'CNY',
      amountBaseCents: 1250,
      projectId: null,
    });
    expect(out.data.projects).toEqual([]);
  });
});

describe('backupUpgraders[4]（v4 → v5 预算周期）', () => {
  const upgrade = backupUpgraders[4]!;

  it('budgets 补 period=month；升到 v5', () => {
    const out = upgrade({
      ...payloadAt(4),
      data: {
        budgets: [
          { id: 'b1', categoryId: null, amount: 500000 },
          { id: 'b2', categoryId: 'cat-1', amount: 100000 },
        ],
      },
    }) as RawBackupPayload & { data: { budgets: Record<string, unknown>[] } };
    expect(out.schemaVersion).toBe(5);
    expect(out.data.budgets.every((b) => b.period === 'month')).toBe(true);
    expect(out.data.budgets[0]).toMatchObject({ id: 'b1', categoryId: null, amount: 500000 });
  });

  it('缺 data / 空数组时不抛错', () => {
    expect(() => upgrade(payloadAt(4))).not.toThrow();
    expect(() => upgrade({ ...payloadAt(4), data: { budgets: [] } })).not.toThrow();
  });
});

describe('完整升级链 v1 → v5', () => {
  it('budget 行最终带 period=month', () => {
    const out = runUpgradeChain(
      {
        ...payloadAt(1),
        data: {
          accounts: [{ id: 'a', type: 'cash', currency: 'CNY' }],
          transactions: [{ id: 'tx', type: 'expense', amount: 1250 }],
          budgets: [{ id: 'b1', categoryId: null, amount: 300000 }],
        },
      },
      1,
      5,
    ) as RawBackupPayload & { data: { budgets: Record<string, unknown>[] } };
    expect(out.schemaVersion).toBe(5);
    expect(out.data.budgets[0]).toMatchObject({ id: 'b1', period: 'month', amount: 300000 });
  });
});

describe('backupUpgraders[5] (v5 -> v6 transfer categories)', () => {
  const upgrade = backupUpgraders[5]!;

  it('adds stable presets and backfills transfer transactions and recurring rules', () => {
    const out = upgrade({
      ...payloadAt(5),
      data: {
        categories: [
          {
            id: 'preset-transfer-account',
            name: '账户互转',
            type: 'transfer',
          },
        ],
        transactions: [
          { id: 'transfer', type: 'transfer', categoryId: null, note: '#legacy' },
          { id: 'expense', type: 'expense', categoryId: null },
        ],
        recurringRules: [{ id: 'rule', type: 'transfer', categoryId: null }],
      },
    }) as RawBackupPayload & {
      data: {
        categories: Record<string, unknown>[];
        transactions: Record<string, unknown>[];
        recurringRules: Record<string, unknown>[];
      };
    };

    expect(out.schemaVersion).toBe(6);
    expect(out.data.categories.filter((category) => category.type === 'transfer')).toHaveLength(5);
    expect(out.data.transactions[0]).toMatchObject({
      categoryId: 'preset-transfer-other',
      note: '#legacy',
    });
    expect(out.data.transactions[1]!.categoryId).toBeNull();
    expect(out.data.recurringRules[0]!.categoryId).toBe('preset-transfer-other');
  });

  it('is idempotent for preset insertion', () => {
    const once = upgrade({ ...payloadAt(5), data: {} });
    const twice = upgrade({ ...once, schemaVersion: 5 });
    const data = twice.data as { categories: Record<string, unknown>[] };
    expect(new Set(data.categories.map((category) => category.id)).size).toBe(5);
  });
});

describe('complete upgrade chain v1 -> v6', () => {
  it('preserves prior upgrades and fills transfer categories', () => {
    const out = runUpgradeChain(
      {
        ...payloadAt(1),
        data: {
          accounts: [{ id: 'a', type: 'cash', currency: 'CNY' }],
          categories: [],
          transactions: [{ id: 'tx', type: 'transfer', amount: 1250, categoryId: null }],
          recurringRules: [{ id: 'rule', type: 'transfer', categoryId: null }],
          budgets: [{ id: 'b1', categoryId: null, amount: 300000 }],
        },
      },
      1,
      6,
    ) as RawBackupPayload & {
      data: {
        transactions: Record<string, unknown>[];
        recurringRules: Record<string, unknown>[];
        budgets: Record<string, unknown>[];
      };
    };

    expect(out.schemaVersion).toBe(6);
    expect(out.data.transactions[0]).toMatchObject({
      categoryId: 'preset-transfer-other',
      toAmount: 1250,
      projectId: null,
    });
    expect(out.data.recurringRules[0]!.categoryId).toBe('preset-transfer-other');
    expect(out.data.budgets[0]!.period).toBe('month');
  });
});

describe('backupUpgraders[6]（v6 → v7 个人资产空表回填）', () => {
  const upgrade = backupUpgraders[6]!;

  it('补 personalAssets / assetValuations 空数组，其余数据原样保留', () => {
    const out = upgrade({
      ...payloadAt(6),
      data: { accounts: [{ id: 'a' }], transactions: [{ id: 'tx' }] },
    }) as RawBackupPayload & {
      data: { accounts: unknown[]; transactions: unknown[]; personalAssets: unknown[]; assetValuations: unknown[] };
    };
    expect(out.schemaVersion).toBe(7);
    expect(out.data.personalAssets).toEqual([]);
    expect(out.data.assetValuations).toEqual([]);
    expect(out.data.accounts).toEqual([{ id: 'a' }]);
    expect(out.data.transactions).toEqual([{ id: 'tx' }]);
  });

  it('不覆盖已有资产数据（前向兼容：v7 备份误走升级链时保留内容）', () => {
    const out = upgrade({
      ...payloadAt(6),
      data: { personalAssets: [{ id: 'pa-1' }], assetValuations: [] },
    }) as RawBackupPayload & { data: { personalAssets: unknown[] } };
    expect(out.data.personalAssets).toEqual([{ id: 'pa-1' }]);
  });
});

describe('backupUpgraders[7]（v7 → v8 出售收入关联列回填）', () => {
  const upgrade = backupUpgraders[7]!;

  it('为个人资产行补 soldTransactionId: null，其余数据原样保留', () => {
    const out = upgrade({
      ...payloadAt(7),
      data: {
        personalAssets: [{ id: 'pa-1', name: '手机' }],
        assetValuations: [{ id: 'val-1' }],
      },
    }) as RawBackupPayload & { data: { personalAssets: Record<string, unknown>[] } };
    expect(out.schemaVersion).toBe(8);
    expect(out.data.personalAssets).toEqual([{ soldTransactionId: null, id: 'pa-1', name: '手机' }]);
  });

  it('已有 soldTransactionId 的行不被覆盖（前向兼容）', () => {
    const out = upgrade({
      ...payloadAt(7),
      data: { personalAssets: [{ id: 'pa-1', soldTransactionId: 'tx-9' }] },
    }) as RawBackupPayload & { data: { personalAssets: Record<string, unknown>[] } };
    expect(out.data.personalAssets).toEqual([{ soldTransactionId: 'tx-9', id: 'pa-1' }]);
  });

  it('缺失 personalAssets 表时补空数组', () => {
    const out = upgrade({ ...payloadAt(7), data: {} }) as RawBackupPayload & {
      data: { personalAssets: unknown[] };
    };
    expect(Array.isArray(out.data.personalAssets)).toBe(true);
  });
});

describe('backupUpgraders[8]（v8 → v9 分期字段回填）', () => {
  const upgrade = backupUpgraders[8]!;

  it('为个人资产行补齐非分期默认值，其余数据原样保留', () => {
    const out = upgrade({
      ...payloadAt(8),
      data: { personalAssets: [{ id: 'pa-1', name: '手机' }] },
    }) as RawBackupPayload & { data: { personalAssets: Record<string, unknown>[] } };
    expect(out.schemaVersion).toBe(9);
    expect(out.data.personalAssets).toEqual([
      {
        installmentPeriods: 0,
        installmentDownPaymentCents: 0,
        installmentInterestCents: 0,
        installmentAnnualRateScaled: null,
        installmentFirstDueDateKey: null,
        installmentAccountId: null,
        installmentCategoryId: null,
        installmentRuleId: null,
        installmentAutoCreate: 1,
        installmentClosedDateKey: null,
        installmentDownPaymentTransactionId: null,
        id: 'pa-1',
        name: '手机',
      },
    ]);
  });

  it('已有分期字段的行不被覆盖（前向兼容）', () => {
    const out = upgrade({
      ...payloadAt(8),
      data: { personalAssets: [{ id: 'pa-1', installmentPeriods: 12 }] },
    }) as RawBackupPayload & { data: { personalAssets: Record<string, unknown>[] } };
    expect(out.data.personalAssets[0]!.installmentPeriods).toBe(12);
  });

  it('缺失 personalAssets 表时补空数组', () => {
    const out = upgrade({ ...payloadAt(8), data: {} }) as RawBackupPayload & {
      data: { personalAssets: unknown[] };
    };
    expect(Array.isArray(out.data.personalAssets)).toBe(true);
  });
});

describe('backupUpgraders[9]（v9 → v10 移除估值）', () => {
  const upgrade = backupUpgraders[9]!;

  it('丢弃 assetValuations 数组并剥离资产行的 currentValueCents', () => {
    const out = upgrade({
      ...payloadAt(9),
      data: {
        personalAssets: [{ id: 'pa-1', name: '手机', currentValueCents: 900 }],
        assetValuations: [{ id: 'val-1', assetId: 'pa-1', valueCents: 900 }],
      },
    }) as RawBackupPayload & {
      data: { personalAssets: Record<string, unknown>[] } & Record<string, unknown>;
    };
    expect(out.schemaVersion).toBe(10);
    expect(out.data.assetValuations).toBeUndefined();
    expect(out.data.personalAssets).toEqual([{ id: 'pa-1', name: '手机' }]);
  });

  it('缺失两表时安全：personalAssets 补空数组，不报错', () => {
    const out = upgrade({ ...payloadAt(9), data: {} }) as RawBackupPayload & {
      data: { personalAssets: unknown[] };
    };
    expect(Array.isArray(out.data.personalAssets)).toBe(true);
  });
});

describe('complete upgrade chain v1 -> v10', () => {
  it('ends at the current schema version with asset table present and valuations dropped', () => {
    const out = runUpgradeChain(
      {
        ...payloadAt(1),
        data: {
          accounts: [],
          categories: [],
          transactions: [],
          personalAssets: [{ id: 'pa-1', currentValueCents: 1 }],
          assetValuations: [{ id: 'val-1' }],
        },
      },
      1,
      10,
    ) as RawBackupPayload & { data: Record<string, unknown> };
    expect(out.schemaVersion).toBe(10);
    expect(Array.isArray(out.data.personalAssets)).toBe(true);
    expect(out.data.assetValuations).toBeUndefined();
    expect((out.data.personalAssets as Record<string, unknown>[])[0]!.currentValueCents).toBeUndefined();
  });
});

describe('backupUpgraders[10]（v10 → v11 规则与分类来源）', () => {
  const upgrade = (p: RawBackupPayload) => backupUpgraders[10]!(p);

  it('transactions 补 categorySource=manual；新增空 categorizationRules；升到 v11', () => {
    const out = upgrade({
      ...payloadAt(10),
      data: {
        transactions: [{ id: 'tx-1', note: '午餐' }, { id: 'tx-2', note: '房租' }],
      },
    }) as RawBackupPayload & {
      data: {
        transactions: Array<Record<string, unknown>>;
        categorizationRules: unknown[];
      };
    };
    expect(out.schemaVersion).toBe(11);
    expect(out.data.transactions.map((t) => t.categorySource)).toEqual(['manual', 'manual']);
    expect(out.data.transactions[0]!.note).toBe('午餐');
    expect(out.data.categorizationRules).toEqual([]);
  });

  it('缺 data / 空数组时不抛错', () => {
    const out = upgrade({ ...payloadAt(10), data: {} }) as RawBackupPayload & {
      data: { transactions: unknown[]; categorizationRules: unknown[] };
    };
    expect(out.data.transactions).toEqual([]);
    expect(Array.isArray(out.data.categorizationRules)).toBe(true);
  });
});

describe('complete upgrade chain v1 -> v12', () => {
  it('ends at the current schema version with rules array and categorySource present', () => {
    const out = runUpgradeChain(
      {
        ...payloadAt(1),
        data: {
          accounts: [],
          categories: [],
          transactions: [{ id: 'tx-1' }],
        },
      },
      1,
      12,
    ) as RawBackupPayload & { data: Record<string, unknown> };
    expect(out.schemaVersion).toBe(12);
    expect(Array.isArray(out.data.categorizationRules)).toBe(true);
    expect((out.data.transactions as Record<string, unknown>[])[0]!.categorySource).toBe('manual');
    expect((out.data.transactions as Record<string, unknown>[])[0]!.tags).toEqual([]);
  });
});

describe('backupUpgraders[11]（v11 → v12 交易标签）', () => {
  const upgrade = (p: RawBackupPayload) => backupUpgraders[11]!(p);

  it('transactions 补空 tags 数组；备注文本保持原样；升到 v12', () => {
    const out = upgrade({
      ...payloadAt(11),
      data: {
        transactions: [
          { id: 'tx-1', note: '【智能识别】午饭' },
          { id: 'tx-2', note: '房租' },
        ],
      },
    }) as RawBackupPayload & { data: { transactions: Array<Record<string, unknown>> } };
    expect(out.schemaVersion).toBe(12);
    expect(out.data.transactions.map((t) => t.tags)).toEqual([[], []]);
    // 备注里的旧标记不在这里改写：是否转换由应用启动时询问用户
    expect(out.data.transactions[0]!.note).toBe('【智能识别】午饭');
  });

  it('已有 tags 的行保留原值；缺 data 时不抛错', () => {
    const out = upgrade({
      ...payloadAt(11),
      data: { transactions: [{ id: 'tx-1', tags: ['智能'] }] },
    }) as RawBackupPayload & { data: { transactions: Array<Record<string, unknown>> } };
    expect(out.data.transactions[0]!.tags).toEqual(['智能']);

    const empty = upgrade({ ...payloadAt(11), data: {} }) as RawBackupPayload & {
      data: { transactions: unknown[] };
    };
    expect(empty.data.transactions).toEqual([]);
  });
});

describe('backupUpgraders[12]（v12 → v13 支付捕获账户映射）', () => {
  const upgrade = (p: RawBackupPayload) => backupUpgraders[12]!(p);

  it('补 captureAccountMappings 空数组；升到 v13', () => {
    const out = upgrade({
      ...payloadAt(12),
      data: { accounts: [{ id: 'a1' }], transactions: [{ id: 'tx-1', tags: [] }] },
    }) as RawBackupPayload & { data: { captureAccountMappings: unknown[]; accounts: unknown[] } };
    expect(out.schemaVersion).toBe(13);
    expect(out.data.captureAccountMappings).toEqual([]);
    expect(out.data.accounts).toEqual([{ id: 'a1' }]);
  });

  it('保留已有 captureAccountMappings 且完整链 v1 → v13 生效', () => {
    const existing = [{ id: 'cam-1', matchKind: 'card_last4', institution: '招商银行', matchKey: '8848', accountId: 'a1', createdAt: 1, updatedAt: 1 }];
    const out = upgrade({
      ...payloadAt(12),
      data: { captureAccountMappings: existing },
    }) as RawBackupPayload & { data: { captureAccountMappings: unknown[] } };
    expect(out.data.captureAccountMappings).toEqual(existing);

    const chained = runUpgradeChain(
      { ...payloadAt(1), data: { accounts: [], categories: [], transactions: [{ id: 't1' }] } },
      1,
      13,
    ) as RawBackupPayload & { data: Record<string, unknown> };
    expect(chained.schemaVersion).toBe(13);
    expect(Array.isArray(chained.data.captureAccountMappings)).toBe(true);
  });
});

describe('backupUpgraders[13]（v13 → v14 项目状态/起止日期/预算）', () => {
  const upgrade = (p: RawBackupPayload) => backupUpgraders[13]!(p);

  it('projects 每行补默认值并升到 v14；已有字段保留原值', () => {
    const out = upgrade({
      ...payloadAt(13),
      data: {
        projects: [
          { id: 'p1', name: '日本旅行' },
          {
            id: 'p2',
            name: '装修',
            status: 'completed',
            startDateKey: '2026-03-01',
            endDateKey: '2026-05-01',
            budgetCents: 500000,
          },
        ],
      },
    }) as RawBackupPayload & { data: { projects: Array<Record<string, unknown>> } };
    expect(out.schemaVersion).toBe(14);
    expect(out.data.projects[0]).toEqual({
      id: 'p1',
      name: '日本旅行',
      status: 'active',
      startDateKey: null,
      endDateKey: null,
      budgetCents: null,
    });
    expect(out.data.projects[1]).toMatchObject({
      status: 'completed',
      startDateKey: '2026-03-01',
      endDateKey: '2026-05-01',
      budgetCents: 500000,
    });
  });

  it('缺 data / 空 projects 时不抛错，且完整链 v1 → v14 生效', () => {
    const out = upgrade({ ...payloadAt(13), data: {} }) as RawBackupPayload & {
      data: { projects: unknown[] };
    };
    expect(out.data.projects).toEqual([]);

    const chained = runUpgradeChain(
      { ...payloadAt(1), data: { accounts: [], categories: [], transactions: [{ id: 't1' }] } },
      1,
      14,
    ) as RawBackupPayload & { data: Record<string, unknown> };
    expect(chained.schemaVersion).toBe(14);
    expect(Array.isArray(chained.data.projects)).toBe(true);
  });
});
