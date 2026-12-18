/**
 * 汇率表：相对本位币（CNY）的各币种汇率。
 *
 * 存储：settings 表一个 JSON key {@link RATES_KEY}，存 `{ fetchedAt, rates }`。
 * settings 已随备份全量导出，shape 不变 → 无需迁移/改备份。
 *
 * 来源：{@link fetchLiveRates} 按国内优先（新浪 → 腾讯）顺序在线拉取，境外 open.er-api 作末位兜底，
 * 并为前面的源没覆盖的币种补缺；全部失败抛错，调用方保留旧缓存，部分成功时没拿到的币种沿用上次缓存的实时值。
 * 离线首启用 {@link DEFAULT_RATES}，保证表单永远拿得到汇率。
 */
import { getSetting, getSettingSync, setSetting } from '@/db/settings';
import { CURRENCY_SYMBOLS } from '@/lib/money';

/** settings key：值形状为 RatesCache（JSON 字符串） */
export const RATES_KEY = 'rates';

/** 缓存判定为陈旧的阈值：24h（mount/回前台时超过则后台刷新） */
export const STALE_MS = 24 * 60 * 60 * 1000;

/** 离线/未拉取时的内置兜底汇率（rateToCNY，近似值，仅 fallback） */
export const DEFAULT_RATES: Record<string, number> = {
  USD: 7.2,
  EUR: 7.8,
  GBP: 9.1,
  JPY: 0.048,
  HKD: 0.92,
  TWD: 0.22,
  KRW: 0.0053,
  SGD: 5.35,
  AUD: 4.75,
  CAD: 5.25,
  PEN: 1.93,
};

/** 支持的币种（含本位币 CNY），由符号表派生 */
export const SUPPORTED_CURRENCIES: readonly string[] = Object.keys(CURRENCY_SYMBOLS);

export type RatesCache = { fetchedAt: number | null; rates: Record<string, number> };

/** 同步读取汇率缓存；rates 与 DEFAULT_RATES 合并，保证每币种都有值。 */
export function getRatesSync(): RatesCache {
  const cached = getSettingSync<RatesCache>(RATES_KEY);
  if (!cached) return { fetchedAt: null, rates: { ...DEFAULT_RATES } };
  return {
    fetchedAt: cached.fetchedAt ?? null,
    rates: { ...DEFAULT_RATES, ...cached.rates },
  };
}

/** 异步读取汇率缓存（合并默认值）。 */
export async function getRates(): Promise<RatesCache> {
  const cached = await getSetting<RatesCache>(RATES_KEY);
  if (!cached) return { fetchedAt: null, rates: { ...DEFAULT_RATES } };
  return {
    fetchedAt: cached.fetchedAt ?? null,
    rates: { ...DEFAULT_RATES, ...cached.rates },
  };
}

/** 缓存是否需要刷新：从未拉取或超过 STALE_MS。 */
export function isStale(cache: Pick<RatesCache, 'fetchedAt'> | null): boolean {
  if (!cache || cache.fetchedAt == null) return true;
  return Date.now() - cache.fetchedAt > STALE_MS;
}

/* ----------------------------- 在线汇率源（国内优先） -----------------------------
 * fetchLiveRates 按新浪 → 腾讯 → open.er-api 取数：首个成功的源为主，它没覆盖的币种继续向后问
 * （腾讯没有韩元与秘鲁索尔的报价）。日后换源只改这里的表与 parseXxx。
 *
 * 以下代码、字段序号与报价单位均为 2026-12-18 实测结果；响应布局变更时按实测调整各 parseXxx，
 * 或让其解析不到任何币种以回落下一源。响应是 GBK，按 UTF-8 解码后中文名称会乱码，
 * 所以只读数值字段。
 */

/** 单个汇率源的超时。RN 的 OkHttp 客户端不设超时，挂起的源会让整条链无限期等待。 */
export const SOURCE_TIMEOUT_MS = 10_000;

/** 新浪外汇（hq.sinajs.cn，必须带 Referer）：代码 fx_s<币种小写>cny，值逗号分隔。
 *  0=时间 1=最新价 2=买入价 3=卖出价 5=最低 6=最高 7=昨收 8=开盘 9=名称；全部按 1 外币报价。
 *  不带 fx_s 前缀的旧代码（USDCNY 等）已失效，返回 FAILED。 */
const SINA_CODES: Readonly<Record<string, string>> = {
  USD: 'fx_susdcny',
  EUR: 'fx_seurcny',
  JPY: 'fx_sjpycny',
  HKD: 'fx_shkdcny',
  GBP: 'fx_sgbpcny',
  AUD: 'fx_saudcny',
  CAD: 'fx_scadcny',
  SGD: 'fx_ssgdcny',
  KRW: 'fx_skrwcny',
  TWD: 'fx_stwdcny',
  PEN: 'fx_spencny',
};
const SINA_URL = `https://hq.sinajs.cn/list=${Object.values(SINA_CODES).join(',')}`;
const SINA_ISO_BY_CODE = new Map(Object.entries(SINA_CODES).map(([iso, code]) => [code, iso]));

function parseSina(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  const re = /var hq_str_(\w+)="([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const iso = SINA_ISO_BY_CODE.get(m[1]!);
    if (!iso) continue;
    const f = m[2]!.split(',');
    const rate = avg(num(f[2]), num(f[3])) ?? num(f[1]);
    if (rate == null) continue;
    out[iso] = rate;
  }
  return out;
}

/** 腾讯财经外汇（qt.gtimg.cn，无 Referer 要求）：代码 fx<币种>cny，值 `~` 分隔。
 *  市场代码,名称,代码,最新价,?,时间,买入价,卖出价,最高,最低,昨收,开盘。
 *  per 为报价单位：fxJPYCNY 是「百日元人民币」，需 ÷100。腾讯没有韩元与秘鲁索尔的报价。 */
const TENCENT_QUOTES: Readonly<Record<string, { code: string; per: number }>> = {
  USD: { code: 'fxUSDCNY', per: 1 },
  EUR: { code: 'fxEURCNY', per: 1 },
  JPY: { code: 'fxJPYCNY', per: 100 },
  HKD: { code: 'fxHKDCNY', per: 1 },
  GBP: { code: 'fxGBPCNY', per: 1 },
  AUD: { code: 'fxAUDCNY', per: 1 },
  CAD: { code: 'fxCADCNY', per: 1 },
  SGD: { code: 'fxSGDCNY', per: 1 },
  TWD: { code: 'fxTWDCNY', per: 1 },
};
const TENCENT_URL = `https://qt.gtimg.cn/q=${Object.values(TENCENT_QUOTES)
  .map((quote) => quote.code)
  .join(',')}`;
const TENCENT_BY_CODE = new Map(
  Object.entries(TENCENT_QUOTES).map(([iso, quote]) => [quote.code, { iso, per: quote.per }] as const),
);

function parseTencent(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  const re = /v_(fx\w+?)="([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const hit = TENCENT_BY_CODE.get(m[1]!);
    if (!hit) continue;
    const f = m[2]!.split('~');
    // 以报文里的代码字段（不含 fx 前缀，如 USDCNY）为锚点定位，
    // 前面字段数变化不影响后面的索引，市场代码（310）与时间戳也不会被当成报价
    const i = f.indexOf(m[1]!.slice(2));
    if (i < 0) continue;
    const quote = avg(num(f[i + 4]), num(f[i + 5])) ?? num(f[i + 1]);
    if (quote == null) continue;
    out[hit.iso] = quote / hit.per;
  }
  return out;
}

/** open.er-api（境外，JSON，末位兜底）：rates[code] = 外币/1CNY，取倒数得 CNY/1外币。 */
const ERAPI_URL = 'https://open.er-api.com/v6/latest/CNY';

function parseErApi(json: unknown): Record<string, number> {
  const r = (json ?? {}) as { rates?: Record<string, unknown> };
  if (!r.rates) throw new Error('er-api: no rates');
  const out: Record<string, number> = {};
  for (const iso of SUPPORTED_CURRENCIES) {
    if (iso === 'CNY') continue;
    const v = r.rates[iso];
    if (typeof v === 'number' && v > 0) out[iso] = 1 / v;
  }
  return out;
}

/** 发起请求并读完响应体，整体受 SOURCE_TIMEOUT_MS 约束；非 2xx 抛状态码。调用方据此回落到下一个源。 */
async function getText(url: string, init: RequestInit = {}): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SOURCE_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(String(res.status));
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

type RateSource = { name: string; load: () => Promise<Record<string, number>> };

const RATE_SOURCES: readonly RateSource[] = [
  {
    name: 'sina',
    load: async () =>
      parseSina(await getText(SINA_URL, { headers: { Referer: 'https://finance.sina.com.cn/' } })),
  },
  { name: 'tencent', load: async () => parseTencent(await getText(TENCENT_URL)) },
  { name: 'er-api', load: async () => parseErApi(JSON.parse(await getText(ERAPI_URL))) },
];

/**
 * 按国内优先顺序取 rateToCNY（1 外币 = N CNY）：首个成功的源为主，它没覆盖的币种继续向后问。
 * 全部失败、或一个币种都没拿到时抛错（调用方吞掉，不覆盖旧缓存）。
 */
export async function fetchLiveRates(): Promise<Record<string, number>> {
  const tried: string[] = [];
  const merged: Record<string, number> = {};
  for (const source of RATE_SOURCES) {
    const missing = SUPPORTED_CURRENCIES.filter((iso) => iso !== 'CNY' && !(iso in merged));
    if (missing.length === 0) break;
    try {
      const live = await source.load();
      // 200 但一个币种都解析不出（代码失效、布局变了）：同样记下来，否则报错里看不出是谁没给数据
      if (Object.keys(live).length === 0) {
        tried.push(`${source.name}:empty`);
        continue;
      }
      for (const iso of missing) {
        const v = live[iso];
        if (typeof v === 'number' && v > 0) merged[iso] = v;
      }
    } catch (err) {
      tried.push(`${source.name}:${err instanceof Error ? err.message : 'err'}`);
    }
  }
  if (Object.keys(merged).length === 0) throw new Error(`所有汇率源均失败 (${tried.join(', ')})`);
  return merged;
}

/**
 * 拉取最新汇率并写入缓存；失败抛错（调用方吞掉，不覆盖旧缓存）。
 * 这次没拿到的币种沿用缓存里上一次的实时值：腾讯没有韩元与秘鲁索尔的报价，境外兜底源也可能不通，
 * 这时退回 DEFAULT_RATES 会把上次的真实值换成手写的近似值。从未拿到过的币种才在读取时回落 DEFAULT_RATES。
 */
export async function refreshRates(): Promise<void> {
  const live = await fetchLiveRates();
  const previous = (await getSetting<RatesCache>(RATES_KEY))?.rates ?? {};
  const rates: Record<string, number> = {};
  for (const iso of SUPPORTED_CURRENCIES) {
    if (iso === 'CNY') continue;
    const v = live[iso] ?? previous[iso];
    if (typeof v === 'number' && v > 0) rates[iso] = v;
  }
  await setSetting(RATES_KEY, { fetchedAt: Date.now(), rates });
}

/* 私有小工具 */
function num(s: string | undefined): number | null {
  if (s == null) return null;
  const n = Number(s.trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}
function avg(a: number | null, b: number | null): number | null {
  if (a == null || b == null) return null;
  return (a + b) / 2;
}
