jest.mock('@/db/settings', () => ({
  getSetting: jest.fn(),
  getSettingSync: jest.fn(),
  setSetting: jest.fn(),
}));

import {
  DEFAULT_RATES,
  SOURCE_TIMEOUT_MS,
  SUPPORTED_CURRENCIES,
  fetchLiveRates,
  getRatesSync,
  isStale,
  refreshRates,
  type RatesCache,
} from '../repository';
import { getSetting, getSettingSync, setSetting } from '@/db/settings';

/** 2026-12-18 实测报文，原样截取（数值字段未改）。 */
const SINA_PAYLOAD = [
  'var hq_str_fx_susdcny="10:56:01,6.7061000000,6.7065000000,6.7061000000,40.0000000000,6.7060000000,6.7095000000,6.7055000000,6.7065000000,在岸人民币,0.0060,0.0004,0.0040,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_seurcny="10:57:29,7.1958,7.1980,7.190000,170,7.187300,7.203600,7.186600,7.1958,欧元兑人民币即期汇率,0.08,0.0058,0.002365,,8.399600,7.158200,,2026-12-18";',
  'var hq_str_fx_sjpycny="10:56:55,0.0415931854,0.0415931854,0.0415249627,1.7428260000,0.0415122067,0.0416684029,0.0414941203,0.0415931854,日元兑人民币,0.1643,0.0001,0.0002,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_shkdcny="10:56:57,0.8561130754,0.8561130754,0.8560178052,6.6726880000,0.8560178052,0.8566411102,0.8559738414,0.8561130754,港元兑人民币,0.0111,0.0001,0.0007,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_sgbpcny="10:56:58,8.5851648352,8.5851648352,8.5800085800,184.1521650000,8.5785365017,8.5918034195,8.5733882030,8.5851648352,英镑兑人民币,0.0601,0.0052,0.0184,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_saudcny="10:56:58,4.3365134432,4.3365134432,4.3252595156,168.7361840000,4.3233895374,4.3383947939,4.3215211755,4.3365134432,澳元兑人民币,0.2602,0.0113,0.0169,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_scadcny="10:56:58,4.6511627907,4.6511627907,4.6446818393,129.6794840000,4.6446818393,4.6554934823,4.6425255339,4.6511627907,加元兑人民币,0.1395,0.0065,0.0130,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_ssgdcny="10:56:57,5.1572975761,5.1572975761,5.1546391753,79.7520660000,5.1546391753,5.1599587203,5.1519835137,5.1572975761,新加坡元兑人民币,0.0516,0.0027,0.0080,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_skrwcny="10:56:57,0.0049932591,0.0049932591,0.0050055061,0.3083810000,0.0050045041,0.0050226017,0.0049917636,0.0049932591,韩元兑人民币,-0.2447,-0.0000,0.0000,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_stwdcny="10:56:55,0.2026794220,0.2026794220,0.2026014020,4.2767220000,0.2025890886,0.2030003451,0.2025726729,0.2026794220,新台币兑人民币,0.0385,0.0001,0.0004,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
  'var hq_str_fx_spencny="10:56:55,1.9357336431,1.9357336431,1.9357336431,78.7954170000,1.9357336431,1.9409937888,1.9331142471,1.9357336431,秘鲁索尔兑人民币,0.0000,0.0000,0.0079,此行情由新浪财经计算得出,0.0000,0.0000,,2026-12-18";',
].join('\n');

/** 腾讯没有韩元与秘鲁索尔的报价（实测十余个候选代码均无返回）。 */
const TENCENT_PAYLOAD = [
  'v_fxUSDCNY="310~美元人民币~USDCNY~6.7064~0~20261218105725~6.7052~6.7060~6.7093~6.7053~6.7063~6.7066~0.0012~0.02~0.37~0.64~0.52~0.01~-4.01~7.0422~6.6449~2026-12-18";',
  'v_fxEURCNY="310~欧元人民币~EURCNY~7.1968~0~20261218105729~7.1923~7.1919~7.2037~7.1903~7.1968~7.1972~0.0045~0.06~-0.13~-0.26~-1.63~-6.48~-12.31~8.3912~7.1566~2026-12-18";',
  'v_fxJPYCNY="310~百日元人民币~JPYCNY~4.1506~0~20261218105730~4.1456~4.1456~4.1599~4.1436~4.1508~4.1628~0.0050~0.12~0.40~0.23~-1.21~-3.31~-6.80~4.5665~4.1188~2026-12-18";',
  'v_fxHKDCNY="310~港币人民币~HKDCNY~0.8557~0~20261218105728~0.8558~0.8558~0.8562~0.8556~0.8557~0.8563~-0.0001~-0.01~0.30~0.64~0.58~0.15~-4.65~0.9048~0.8465~2026-12-18";',
  'v_fxGBPCNY="310~英镑人民币~GBPCNY~8.5807~0~20261218105729~8.5770~8.5689~8.5878~8.5656~8.5807~8.5831~0.0037~0.04~-0.59~-0.85~-1.68~-4.20~-8.84~9.6375~8.5254~2026-12-18";',
  'v_fxAUDCNY="310~澳元人民币~AUDCNY~4.3322~0~20261218105729~4.3226~4.3223~4.3338~4.3169~4.3322~4.3372~0.0096~0.22~-0.56~-1.20~-1.82~-9.11~-7.05~4.9543~4.2760~2026-12-18";',
  'v_fxCADCNY="310~加元人民币~CADCNY~4.6504~0~20261218105729~4.6443~4.6442~4.6537~4.6432~4.6504~4.6508~0.0061~0.13~0.09~-0.67~0.01~-2.97~-8.64~5.1567~4.6307~2026-12-18";',
  'v_fxSGDCNY="310~新加坡元人民币~SGDCNY~5.1560~0~20261218105730~5.1538~5.1501~5.1589~5.1501~5.1562~5.1566~0.0022~0.04~0.06~0.21~-0.31~-1.91~-5.12~5.5223~5.1395~2026-12-18";',
  'v_fxTWDCNY="310~新台币人民币~TWDCNY~0.2023~0~20261218105717~0.2023~0.2026~0.2026~0.2023~0.2023~0.2027~0.0000~0.00~0.25~0.40~0.10~-3.67~-8.96~0.2236~0.2009~2026-12-18";',
].join('\n');

/** 腾讯实际覆盖的 9 个币种。 */
const TENCENT_ISOS = ['AUD', 'CAD', 'EUR', 'GBP', 'HKD', 'JPY', 'SGD', 'TWD', 'USD'];

/** 新浪对已失效的旧代码的返回。 */
const SINA_FAILED = 'var hq_str_sys_auth="FAILED";';

/** 新浪失效 → 腾讯可用 → open.er-api 不通：整条链只拿得到腾讯的 9 个币种。 */
const TENCENT_ONLY = [
  { match: /sinajs/, body: SINA_FAILED },
  { match: /qt\.gtimg/, body: TENCENT_PAYLOAD },
  { match: /er-api/, body: '', status: 500 },
];

describe('currency/repository', () => {
  const realFetch = global.fetch;

  beforeEach(() => {
    jest.mocked(getSetting).mockReset();
    (getSettingSync as unknown as jest.Mock).mockReset();
    jest.mocked(setSetting).mockReset();
  });

  afterEach(() => {
    global.fetch = realFetch;
    jest.useRealTimers();
  });

  /** 构造 fetch Response 的最小桩（避免依赖 Node 的 Response 全局）。 */
  function res(body: string, status = 200) {
    return {
      status,
      ok: status >= 200 && status < 300,
      text: async () => body,
      json: async () => JSON.parse(body),
    };
  }

  type Call = { url: string; init: RequestInit | undefined };

  /** 按 URL 路由的 fetch 桩，记录每次调用；未命中的 URL 一律 404。 */
  function stubFetch(routes: { match: RegExp; body: string; status?: number }[]): {
    calls: Call[];
  } {
    const calls: Call[] = [];
    global.fetch = (async (url, init) => {
      calls.push({ url: url.toString(), init });
      const u = url.toString();
      for (const r of routes) {
        if (r.match.test(u)) return res(r.body, r.status ?? 200) as unknown as Response;
      }
      return res('', 404) as unknown as Response;
    }) as typeof fetch;
    return { calls };
  }

  function hosts(calls: Call[]): string[] {
    return calls.map((c) => new URL(c.url).host);
  }

  describe('isStale', () => {
    it('null 视作陈旧', () => {
      expect(isStale(null)).toBe(true);
    });
    it('fetchedAt 缺失视作陈旧', () => {
      expect(isStale({ fetchedAt: null })).toBe(true);
    });
    it('近期未过期', () => {
      expect(isStale({ fetchedAt: Date.now() - 60_000 })).toBe(false);
    });
    it('超过 24h 视作陈旧', () => {
      expect(isStale({ fetchedAt: Date.now() - 25 * 3600_000 })).toBe(true);
    });
  });

  describe('SUPPORTED_CURRENCIES', () => {
    it('含秘鲁索尔（PEN），且带内置兜底汇率', () => {
      expect(SUPPORTED_CURRENCIES).toContain('PEN');
      expect(DEFAULT_RATES.PEN).toBeGreaterThan(0);
    });
  });

  describe('getRatesSync', () => {
    it('缓存写于新增币种之前时，缺的币种用内置兜底值补齐', () => {
      (getSettingSync as unknown as jest.Mock).mockReturnValue({
        fetchedAt: 1,
        rates: { USD: 7 },
      });
      const { rates } = getRatesSync();
      expect(rates.USD).toBe(7);
      expect(rates.PEN).toBe(DEFAULT_RATES.PEN);
    });
  });

  describe('fetchLiveRates（多源链）', () => {
    it('新浪：fx_s 布局取买卖中点，11 个币种齐全且都按 1 外币计，带 Referer，不触达后续源', async () => {
      const { calls } = stubFetch([{ match: /sinajs/, body: SINA_PAYLOAD }]);
      const r = await fetchLiveRates();
      expect(hosts(calls)).toEqual(['hq.sinajs.cn']);
      expect(calls[0]!.init?.headers).toEqual({ Referer: 'https://finance.sina.com.cn/' });
      expect(Object.keys(r).sort()).toEqual(
        SUPPORTED_CURRENCIES.filter((c) => c !== 'CNY').sort(),
      );
      expect(r.USD).toBeCloseTo(6.7063, 6); // (6.7065 + 6.7061) / 2
      expect(r.JPY).toBeCloseTo(0.04155907, 7); // 按 1 日元报价，不 ÷100
      expect(r.KRW).toBeCloseTo(0.00499938, 7);
      expect(r.PEN).toBeCloseTo(1.9357336431, 9);
    });

    it('新浪：买卖价缺失时退回最新价', async () => {
      // 实测报文的顺序是「最新价,买入价,卖出价」；把最新价改掉、买卖价置 0
      const line = SINA_PAYLOAD.split('\n').find((l) => l.includes('fx_spencny'))!;
      stubFetch([
        {
          match: /sinajs/,
          body: line.replace('1.9357336431,1.9357336431,1.9357336431', '1.94,0.0000,0.0000'),
        },
      ]);
      const r = await fetchLiveRates();
      expect(Object.keys(r)).toEqual(['PEN']);
      expect(r.PEN).toBe(1.94);
    });

    it('新浪失效（FAILED）→ 腾讯：~ 布局取买卖中点，不把市场代码 310 当报价，百日元 ÷100', async () => {
      const { calls } = stubFetch([
        { match: /sinajs/, body: SINA_FAILED },
        { match: /qt\.gtimg/, body: TENCENT_PAYLOAD },
        { match: /er-api/, body: JSON.stringify({ rates: { KRW: 200, PEN: 0.516918, USD: 0.148964 } }) },
      ]);
      const r = await fetchLiveRates();
      expect(hosts(calls)).toEqual(['hq.sinajs.cn', 'qt.gtimg.cn', 'open.er-api.com']);
      expect(r.USD).toBeCloseTo(6.7056, 6); // (6.7052 + 6.7060) / 2；旧解析会得到 (310 + 6.7064) / 2
      expect(r.JPY).toBeCloseTo(0.041456, 6); // (4.1456 + 4.1456) / 2 / 100
    });

    it('腾讯：名称乱码或前面多出一个字段都不影响解析（以代码字段定位）', async () => {
      // RN 把 GBK 响应按 UTF-8 解码，中文名称会变成替换符；再往美元那行的名称前塞一个字段
      const garbled = TENCENT_PAYLOAD.replace(/百日元人民币/, '\uFFFD\uFFFD').replace(
        '310~美元人民币~',
        '310~\uFFFD~extra~',
      );
      stubFetch([{ match: /qt\.gtimg/, body: garbled }]);
      const r = await fetchLiveRates();
      expect(r.USD).toBeCloseTo(6.7056, 6);
      expect(r.JPY).toBeCloseTo(0.041456, 6);
    });

    it('腾讯缺的韩元 / 秘鲁索尔由 open.er-api 补齐，且后到的源不覆盖先到的值', async () => {
      stubFetch([
        { match: /sinajs/, body: SINA_FAILED },
        { match: /qt\.gtimg/, body: TENCENT_PAYLOAD },
        { match: /er-api/, body: JSON.stringify({ rates: { KRW: 200, PEN: 0.516918, USD: 0.148964 } }) },
      ]);
      const r = await fetchLiveRates();
      expect(Object.keys(r).sort()).toEqual(
        SUPPORTED_CURRENCIES.filter((c) => c !== 'CNY').sort(),
      );
      expect(r.KRW).toBeCloseTo(1 / 200, 10);
      expect(r.PEN).toBeCloseTo(1 / 0.516918, 6);
      expect(r.USD).not.toBeCloseTo(1 / 0.148964, 3);
    });

    it('补缺口的 open.er-api 失败时保留腾讯的结果，不抛错', async () => {
      stubFetch(TENCENT_ONLY);
      const r = await fetchLiveRates();
      expect(Object.keys(r).sort()).toEqual(TENCENT_ISOS);
    });

    it('先到的源优先：新浪只回了部分币种时，腾讯补齐其余且不覆盖新浪已有的', async () => {
      const partial = SINA_PAYLOAD.split('\n')
        .filter((line) => /fx_susdcny|fx_spencny/.test(line))
        .join('\n');
      const { calls } = stubFetch([
        { match: /sinajs/, body: partial },
        { match: /qt\.gtimg/, body: TENCENT_PAYLOAD },
      ]);
      const r = await fetchLiveRates();
      expect(hosts(calls)).toEqual(['hq.sinajs.cn', 'qt.gtimg.cn', 'open.er-api.com']);
      expect(r.USD).toBeCloseTo(6.7063, 6); // 新浪的值
      expect(r.USD).not.toBeCloseTo(6.7056, 6); // 不是腾讯的值
      expect(r.EUR).toBeCloseTo((7.1923 + 7.1919) / 2, 8);
      expect(r.KRW).toBeUndefined(); // 腾讯没有，open.er-api 这次 404
    });

    it('新浪、腾讯都失败时由 open.er-api 兜底：rates 取倒数得 rateToCNY', async () => {
      stubFetch([{ match: /er-api/, body: JSON.stringify({ rates: { USD: 0.14, EUR: 0.13 } }) }]);
      const r = await fetchLiveRates();
      expect(r.USD).toBeCloseTo(1 / 0.14, 5);
      expect(r.EUR).toBeCloseTo(1 / 0.13, 5);
    });

    it('单个源挂起超过 10 秒即中止并回落到下一个源', async () => {
      jest.useFakeTimers();
      let sinaSignal: AbortSignal | null | undefined;
      global.fetch = (async (url, init) => {
        const u = url.toString();
        if (/sinajs/.test(u)) {
          sinaSignal = init?.signal;
          return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          });
        }
        if (/qt\.gtimg/.test(u)) return res(TENCENT_PAYLOAD) as unknown as Response;
        return res('', 404) as unknown as Response;
      }) as typeof fetch;
      const pending = fetchLiveRates();
      await jest.advanceTimersByTimeAsync(SOURCE_TIMEOUT_MS - 1);
      expect(sinaSignal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      const r = await pending;
      expect(sinaSignal?.aborted).toBe(true);
      expect(r.USD).toBeCloseTo(6.7056, 6);
    });

    it('全部源失败时抛错', async () => {
      stubFetch([{ match: /.*/, body: '', status: 500 }]);
      await expect(fetchLiveRates()).rejects.toThrow(/汇率源/);
    });

    it('源返回 200 但一个币种都解析不出时，错误信息里记下这个源', async () => {
      stubFetch([
        { match: /sinajs/, body: SINA_FAILED },
        { match: /qt\.gtimg/, body: 'v_pv_none_match="1";' },
        { match: /er-api/, body: '{}' },
      ]);
      await expect(fetchLiveRates()).rejects.toThrow(/sina:empty, tencent:empty/);
    });
  });

  describe('refreshRates', () => {
    /** refreshRates 实际写入缓存的值 */
    async function savedCache(): Promise<RatesCache> {
      return jest.mocked(setSetting).mock.calls[0]![1] as RatesCache;
    }

    it('部分成功时，没拿到的币种沿用上次缓存的实时值，而不是退回内置兜底值', async () => {
      // 上次拿到了韩元与秘鲁索尔；这次腾讯没有这两个报价、open.er-api 不通
      jest.mocked(getSetting).mockResolvedValue({
        fetchedAt: 1,
        rates: { USD: 7, KRW: 0.00499, PEN: 1.9365 },
      });
      stubFetch(TENCENT_ONLY);
      await refreshRates();
      const saved = await savedCache();
      expect(saved.rates.USD).toBeCloseTo(6.7056, 6); // 新值不被旧缓存盖住
      expect(saved.rates.KRW).toBe(0.00499);
      expect(saved.rates.PEN).toBe(1.9365);
      expect(saved.fetchedAt).toBeGreaterThan(1);
    });

    it('没有旧缓存时，没拿到的币种不写入（读取时才回落内置兜底值）', async () => {
      jest.mocked(getSetting).mockResolvedValue(null);
      stubFetch(TENCENT_ONLY);
      await refreshRates();
      const saved = await savedCache();
      expect(Object.keys(saved.rates).sort()).toEqual(TENCENT_ISOS);
    });

    it('全部源失败时不写缓存', async () => {
      stubFetch([{ match: /.*/, body: '', status: 500 }]);
      await expect(refreshRates()).rejects.toThrow(/汇率源/);
      expect(setSetting).not.toHaveBeenCalled();
    });
  });
});
