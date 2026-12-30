import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

jest.mock('@/db/client', () => {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const sqlite = new DatabaseSync(':memory:');
  const { drizzle } = require('drizzle-orm/sqlite-proxy');
  const db = drizzle(
    async (
      query: string,
      params: import('node:sqlite').SQLInputValue[],
      method: string,
    ) => {
      const statement = sqlite.prepare(query);
      statement.setReturnArrays(true);
      if (method === 'run') {
        statement.run(...params);
        return { rows: [] };
      }
      return {
        rows:
          method === 'get' ? statement.get(...params) : statement.all(...params),
      };
    },
  );
  return { db, sqlite, withTransaction: (fn: () => Promise<unknown>) => fn() };
});

jest.mock('@/lib/id', () => {
  let sequence = 0;
  return { newId: () => `review-test-${++sequence}` };
});

import { ParseError } from '@/features/llm/chat';
import {
  EmptyProjectError,
  PROJECT_REVIEW_ANALYSIS_VERSION,
  buildProjectReviewSnapshot,
  decodeProjectReviewAnalysis,
  generateProjectReview,
  getStoredProjectReview,
} from '../review';
import { getProjectDetailStats } from '../repository';

const sqlite = require('@/db/client')
  .sqlite as import('node:sqlite').DatabaseSync;

const ANALYSIS = {
  headline: '一趟吃住行都克制的旅行',
  verdict: '总支出控制在预算内，住宿占了大头但整体节奏稳定。',
  costStructureHighlight: '住宿占七成，是这趟行程的绝对主项。',
  biggestSurprise: '外币餐饮的占比比预期低。',
  lessonsForNextTime: ['住宿提前两周锁定价格', '留出 10% 的机动预算'],
};

function validContent(analysis: Record<string, unknown> = ANALYSIS): string {
  return JSON.stringify(analysis);
}

function okResponse(content: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 120, completion_tokens: 60 },
    }),
  } as unknown as Response;
}

function errorResponse(status: number) {
  return {
    ok: false,
    status,
    json: async () => ({}),
  } as unknown as Response;
}

const SETTINGS = {
  apiKey: 'test-key',
  baseUrl: 'https://llm.invalid',
  model: 'deepseek-flash',
  timeoutMs: 5_000,
};

function seed() {
  sqlite.exec(`INSERT INTO accounts
    (id, name, type, icon, color, initial_balance, currency, rate_to_base, include_in_total, archived, created_at, updated_at)
    VALUES ('cash', '秘密账户', 'cash', 'wallet', '#123456', 0, 'CNY', 1000000, 1, 0, 1, 1)`);
  sqlite.exec(`INSERT INTO categories (id, name, type, icon, color, parent_id, archived) VALUES
    ('travel', '旅行', 'expense', 'plane', '#222222', NULL, 0),
    ('flights', '机票', 'expense', 'plane', '#333333', 'travel', 0),
    ('hotel', '住宿', 'expense', 'house', '#444444', NULL, 0)`);
  sqlite.exec(`INSERT INTO projects
    (id, name, icon, color, sort_order, archived, status, start_date_key, end_date_key, budget_cents, created_at, updated_at)
    VALUES
    ('p_trip', '日本旅行', 'plane', '#F97316', 1, 0, 'active', '2026-10-01', '2026-10-05', 150000, 1, 1),
    ('p_empty', '空项目', 'package', '#9CA3AF', 2, 0, 'active', NULL, NULL, NULL, 2, 2)`);

  const insert = sqlite.prepare(`INSERT INTO transactions (id, type, amount, currency, exchange_rate,
    amount_base_cents, fee, account_id, to_account_id, to_amount, category_id, project_id, date, date_key, note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)`);
  insert.run('t1', 'expense', 10_000, 'JPY', 4_800, 48_000, 0, 'cash', 'flights', 'p_trip', 100, '2026-10-02', '秘密备注-机票-13800138000', 100, 100);
  insert.run('t2', 'expense', 120_000, 'CNY', 1_000_000, 120_000, 0, 'cash', 'hotel', 'p_trip', 100, '2026-10-03', '秘密备注-酒店', 100, 100);
  insert.run('t3', 'expense', 30_000, 'CNY', 1_000_000, 30_000, 0, 'cash', 'hotel', 'p_trip', 100, '2026-10-04', '深夜加住', 100, 100);
}

beforeAll(() => {
  const directory = join(process.cwd(), 'src/db/migrations');
  for (const file of readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort())
    sqlite.exec(readFileSync(join(directory, file), 'utf8'));
});

beforeEach(() => {
  sqlite.exec(
    'DELETE FROM transactions; DELETE FROM project_reports; DELETE FROM llm_usage; DELETE FROM projects; DELETE FROM accounts; DELETE FROM categories;',
  );
  seed();
});

afterAll(() => sqlite.close());

describe('buildProjectReviewSnapshot', () => {
  it('只包含脱敏聚合：不含账户名、备注、项目名与精确日期', async () => {
    const stats = (await getProjectDetailStats('p_trip'))!;
    const snapshot = buildProjectReviewSnapshot(stats);

    expect(snapshot.durationDays).toBe(5);
    expect(snapshot.txCount).toBe(3);
    expect(snapshot.totals).toEqual({
      expenseCents: 198_000,
      incomeCents: 0,
      dailyAverageCents: 39_600,
      largestExpenseCents: 120_000,
      activeDays: 3,
    });
    expect(snapshot.budget).toEqual({
      budgetCents: 150_000,
      varianceCents: 48_000,
      variancePct: 32,
      usedPct: 132,
    });
    expect(snapshot.categories).toEqual([
      { name: '住宿', totalCents: 150_000, pct: 75.8 },
      { name: '旅行', totalCents: 48_000, pct: 24.2 },
    ]);
    expect(snapshot.currencies).toEqual([
      { currency: 'CNY', totalCents: 150_000, pct: 75.8 },
      { currency: 'JPY', totalCents: 48_000, pct: 24.2 },
    ]);
    expect(snapshot.dailySpend).toEqual([
      { day: 1, expenseCents: 0 },
      { day: 2, expenseCents: 48_000 },
      { day: 3, expenseCents: 120_000 },
      { day: 4, expenseCents: 30_000 },
      { day: 5, expenseCents: 0 },
    ]);
    expect(snapshot.topExpenses).toEqual([
      { categoryName: '住宿', amountCents: 120_000, dayOffset: 2 },
      { categoryName: '旅行', amountCents: 48_000, dayOffset: 1 },
      { categoryName: '住宿', amountCents: 30_000, dayOffset: 3 },
    ]);

    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain('秘密账户');
    expect(serialized).not.toContain('秘密备注');
    expect(serialized).not.toContain('13800138000');
    expect(serialized).not.toContain('日本旅行');
    expect(serialized).not.toContain('2026-10-0');
    expect(serialized).not.toContain('t1');
  });

  it('无预算时 budget 为 null，并把超长每日曲线压缩到 ≤60 个点', async () => {
    const stats = (await getProjectDetailStats('p_trip'))!;
    const snapshot = buildProjectReviewSnapshot({
      ...stats,
      project: { ...stats.project, budgetCents: null },
      durationDays: 200,
      dailySeries: Array.from({ length: 200 }, (_, index) => ({
        dateKey: '2026-01-01',
        dayOffset: index,
        label: String(index + 1),
        detailLabel: `Day ${index + 1}`,
        expenseCents: index === 199 ? 700 : 0,
      })),
    });
    expect(snapshot.budget).toBeNull();
    expect(snapshot.dailySpend.length).toBeLessThanOrEqual(60);
    expect(snapshot.dailySpend.reduce((sum, point) => sum + point.expenseCents, 0)).toBe(700);
  });
});

describe('decodeProjectReviewAnalysis', () => {
  it('解析严格结构并在缺失/多余字段时抛出 invalid_response', () => {
    expect(decodeProjectReviewAnalysis(validContent())).toEqual(ANALYSIS);

    expect(() => decodeProjectReviewAnalysis('not json')).toThrow(ParseError);
    try {
      decodeProjectReviewAnalysis(validContent({ ...ANALYSIS, extra: true }));
      throw new Error('expected failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      expect((error as ParseError).failure).toBe('invalid_response');
    }
    const { lessonsForNextTime: _omitted, ...missing } = ANALYSIS;
    expect(() => decodeProjectReviewAnalysis(validContent(missing))).toThrow(ParseError);
    expect(() => decodeProjectReviewAnalysis(validContent({ ...ANALYSIS, lessonsForNextTime: [] }))).toThrow(ParseError);
  });
});

describe('generateProjectReview', () => {
  it('发送脱敏快照、严格解码、按 project_review 记录用量并覆盖存档', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const http = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      return okResponse(validContent());
    }) as unknown as typeof fetch;

    const stored = await generateProjectReview('p_trip', { settings: SETTINGS, http });
    expect(stored.projectId).toBe('p_trip');
    expect(stored.analysis).toEqual(ANALYSIS);
    expect(stored.analysisVersion).toBe(PROJECT_REVIEW_ANALYSIS_VERSION);
    expect(stored.model).toBe('deepseek-flash');
    expect(stored.costMicros).toBeGreaterThan(0);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://llm.invalid/chat/completions');
    expect(calls[0]!.body.model).toBe('deepseek-flash');
    const messages = calls[0]!.body.messages as Array<{ role: string; content: string }>;
    expect(messages[0]!.role).toBe('system');
    const payload = messages[1]!.content;
    expect(payload).not.toContain('秘密账户');
    expect(payload).not.toContain('2026-10-02');
    expect(JSON.parse(payload)).toEqual(stored.snapshot);

    const usageRows = await sqlite
      .prepare('SELECT source, model, cost_micros FROM llm_usage')
      .all() as Array<{ source: string; model: string; cost_micros: number }>;
    expect(usageRows).toHaveLength(1);
    expect(usageRows[0]!.source).toBe('project_review');
    expect(usageRows[0]!.model).toBe('deepseek-flash');
    expect(usageRows[0]!.cost_micros).toBeGreaterThan(0);

    // 再次生成覆盖同一行，不产生重复
    const second = {
      ...ANALYSIS,
      headline: '第二次复盘',
    };
    const http2 = (async () => okResponse(validContent(second))) as unknown as typeof fetch;
    const regenerated = await generateProjectReview('p_trip', { settings: SETTINGS, http: http2 });
    expect(regenerated.analysis.headline).toBe('第二次复盘');
    const rows = await sqlite
      .prepare('SELECT project_id, analysis FROM project_reports')
      .all() as Array<{ project_id: string; analysis: string }>;
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.analysis).headline).toBe('第二次复盘');
    const allUsage = await sqlite.prepare('SELECT source FROM llm_usage').all() as Array<{ source: string }>;
    expect(allUsage).toHaveLength(2);
    expect(allUsage.every((row) => row.source === 'project_review')).toBe(true);
  });

  it('空项目与不存在的项目在调用模型前报错', async () => {
    const http = jest.fn() as unknown as typeof fetch;
    await expect(generateProjectReview('p_empty', { settings: SETTINGS, http })).rejects.toThrow(EmptyProjectError);
    await expect(generateProjectReview('missing', { settings: SETTINGS, http })).rejects.toThrow('Project not found');
    expect(http).not.toHaveBeenCalled();
  });

  it('模型失败或返回非法结构时抛 ParseError 且不覆盖已有存档', async () => {
    await generateProjectReview('p_trip', {
      settings: SETTINGS,
      http: (async () => okResponse(validContent())) as unknown as typeof fetch,
    });

    const failedHttp = (async () => errorResponse(500)) as unknown as typeof fetch;
    await expect(generateProjectReview('p_trip', { settings: SETTINGS, http: failedHttp })).rejects.toMatchObject({
      name: 'ParseError',
      failure: 'server',
    });

    const badJsonHttp = (async () => okResponse('{"headline": 1}')) as unknown as typeof fetch;
    await expect(generateProjectReview('p_trip', { settings: SETTINGS, http: badJsonHttp })).rejects.toMatchObject({
      name: 'ParseError',
      failure: 'invalid_response',
    });

    const stored = await getStoredProjectReview('p_trip');
    expect(stored?.analysis.headline).toBe(ANALYSIS.headline);
  });

  it('缺 key 时抛 missing_key（由页面展示未配置提示）', async () => {
    await expect(
      generateProjectReview('p_trip', {
        settings: { ...SETTINGS, apiKey: '' },
        http: (async () => okResponse(validContent())) as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ name: 'ParseError', failure: 'missing_key' });
  });

  it('支持注入 transport 以绕过网络层做确定性测试', async () => {
    const transport = jest.fn(async () => ({
      choices: [{ message: { content: validContent() } }],
    }));
    const stored = await generateProjectReview('p_trip', { settings: SETTINGS, transport });
    expect(stored.analysis).toEqual(ANALYSIS);
    expect(stored.costMicros).toBe(0);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe('getStoredProjectReview', () => {
  it('缺失/损坏/旧契约版本返回 null，正常存档可离线读取', async () => {
    await expect(getStoredProjectReview('missing')).resolves.toBeNull();

    await generateProjectReview('p_trip', {
      settings: SETTINGS,
      http: (async () => okResponse(validContent())) as unknown as typeof fetch,
    });
    const stored = await getStoredProjectReview('p_trip');
    expect(stored?.analysis).toEqual(ANALYSIS);
    expect(stored?.snapshot.totals.expenseCents).toBe(198_000);

    sqlite.prepare('UPDATE project_reports SET analysis_version = 0 WHERE project_id = ?').run('p_trip');
    await expect(getStoredProjectReview('p_trip')).resolves.toBeNull();

    sqlite.prepare('UPDATE project_reports SET analysis_version = ?, analysis = ? WHERE project_id = ?').run(
      PROJECT_REVIEW_ANALYSIS_VERSION,
      '{broken',
      'p_trip',
    );
    await expect(getStoredProjectReview('p_trip')).resolves.toBeNull();
  });
});
