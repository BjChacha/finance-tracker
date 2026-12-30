import patterns from "./validation-patterns.json";

export type NaturalLanguageDay =
  | "today"
  | "yesterday"
  | "before_yesterday"
  | "unknown";
const words: ReadonlyArray<readonly [string, NaturalLanguageDay]> = [
  ["\u524d\u5929", "before_yesterday"],
  ["\u6628\u5929", "yesterday"],
  ["\u6628\u665a", "yesterday"],
  ["\u6628\u65e5", "yesterday"],
  ["\u4eca\u5929", "today"],
  ["\u4eca\u65e5", "today"],
  ["\u4eca\u65e9", "today"],
];
const unsupported = new RegExp(patterns.unsupportedCalendar, "u");
const uncertainDate =
  /\p{Decimal_Number}{4}[-/]\p{Decimal_Number}{1,2}[-/]\p{Decimal_Number}{1,2}|[\p{Decimal_Number}\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341]+\u6708[\p{Decimal_Number}\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341]+[\u65e5\u53f7]|(?:\u4e0a|\u4e0b)(?:\u5468|\u661f\u671f|\u4e2a\u6708)|[\p{Decimal_Number}\u4e00\u4e8c\u4e24\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341]+(?:\u5929|\u5468|\u4e2a\u6708|\u5e74)[\u524d\u540e]|\u660e\u5929|\u540e\u5929|\u5927\u524d\u5929/u;

export function dayFromEvidence(text: string): NaturalLanguageDay {
  const found = new Set(
    words.filter(([word]) => text.includes(word)).map(([, day]) => day),
  );
  if (found.size > 1 || uncertainDate.test(text)) return "unknown";
  return found.values().next().value ?? "today";
}

export function requiresDateConfirmation(text: string): boolean {
  return unsupported.test(text);
}

export type NaturalLanguagePeriod = { hours: number; minutes: number };

/** Only explicit period words are evidence; meal words such as 午饭 or 夜宵 are not. */
const PERIOD_WORDS: ReadonlyArray<readonly [string, NaturalLanguagePeriod]> = [
  ["\u51cc\u6668", { hours: 1, minutes: 0 }],
  ["\u6e05\u6668", { hours: 6, minutes: 0 }],
  ["\u65e9\u6668", { hours: 7, minutes: 0 }],
  ["\u65e9\u4e0a", { hours: 8, minutes: 0 }],
  ["\u4e0a\u5348", { hours: 10, minutes: 0 }],
  ["\u4e2d\u5348", { hours: 12, minutes: 0 }],
  ["\u6b63\u5348", { hours: 12, minutes: 0 }],
  ["\u4e0b\u5348", { hours: 15, minutes: 0 }],
  ["\u508d\u6669", { hours: 18, minutes: 0 }],
  ["\u665a\u4e0a", { hours: 20, minutes: 0 }],
  ["\u665a\u95f4", { hours: 20, minutes: 0 }],
  ["\u591c\u91cc", { hours: 22, minutes: 0 }],
  ["\u591c\u665a", { hours: 22, minutes: 0 }],
  ["\u534a\u591c", { hours: 0, minutes: 0 }],
  ["\u5348\u591c", { hours: 0, minutes: 0 }],
];

/** Conflicting or absent period words leave the clock component untouched. */
export function periodFromEvidence(text: string): NaturalLanguagePeriod | null {
  const found = PERIOD_WORDS.filter(([word]) => text.includes(word));
  const distinct = new Set(
    found.map(([, period]) => `${period.hours}:${period.minutes}`),
  );
  if (distinct.size !== 1) return null;
  return found[0][1];
}

/** Applies a period to a day offset in the device's local time zone. */
export function atTimeOfDay(
  dayMs: number,
  period: NaturalLanguagePeriod,
): number {
  const date = new Date(dayMs);
  date.setHours(period.hours, period.minutes, 0, 0);
  return date.getTime();
}

const CHINESE_DIGIT_MAP: Record<string, number> = {
  "\u96f6": 0,
  "\u3007": 0,
  "\u4e00": 1,
  "\u4e8c": 2,
  "\u4e24": 2,
  "\u4e09": 3,
  "\u56db": 4,
  "\u4e94": 5,
  "\u516d": 6,
  "\u4e03": 7,
  "\u516b": 8,
  "\u4e5d": 9,
};

const WEEKDAY_MAP: Record<string, number> = {
  "\u4e00": 1,
  "\u4e8c": 2,
  "\u4e09": 3,
  "\u56db": 4,
  "\u4e94": 5,
  "\u516d": 6,
  "\u65e5": 7,
  "\u5929": 7,
};

function parseChineseOrArabicNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10);
  }
  if (trimmed === "\u5341") return 10;
  if (trimmed.includes("\u5341")) {
    const parts = trimmed.split("\u5341");
    if (parts.length !== 2) return null;
    const tens = parts[0] === "" ? 1 : CHINESE_DIGIT_MAP[parts[0]];
    const ones = parts[1] === "" ? 0 : CHINESE_DIGIT_MAP[parts[1]];
    if (tens === undefined || ones === undefined) return null;
    return tens * 10 + ones;
  }
  let value = 0;
  for (const ch of trimmed) {
    const digit = CHINESE_DIGIT_MAP[ch];
    if (digit === undefined) return null;
    value = value * 10 + digit;
  }
  return value;
}

function buildValidLocalDate(
  year: number,
  month: number,
  day: number,
  template: Date,
): Date | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(
    year,
    month - 1,
    day,
    template.getHours(),
    template.getMinutes(),
    template.getSeconds(),
    template.getMilliseconds(),
  );
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

const FULL_DATE_RE = /(\d{4})[-/\u5e74](\d{1,2})[-/\u6708](\d{1,2})[\u65e5\u53f7]?/gu;
const MONTH_DAY_RE =
  /([0-9\u96f6\u3007\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341]{1,3})\u6708([0-9\u96f6\u3007\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341]{1,3})[\u65e5\u53f7]/gu;
const RELATIVE_WEEKDAY_RE =
  /(\u4e0a|\u672c|\u8fd9)(?:\u5468|\u661f\u671f|\u793c\u62dc)([\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u65e5\u5929])/gu;

/**
 * Deterministically resolves explicit calendar dates (`2026-03-05`, `3月5日`, `3月5号`,
 * `十二月三号`, `上周五`, `本周三`) relative to `nowMs` in the local time zone.
 * Returns null when absent, invalid (e.g. `2月30日`), or ambiguous (multiple distinct dates).
 */
export function resolveExplicitDateMs(
  text: string,
  nowMs: number,
): number | null {
  if (!Number.isFinite(nowMs)) return null;
  const now = new Date(nowMs);
  const candidates = new Map<string, number>();

  const register = (date: Date | null) => {
    if (!date) return;
    const key = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    candidates.set(key, date.getTime());
  };

  let hasInvalid = false;
  const fullMatches = [...text.matchAll(FULL_DATE_RE)];
  const matchedFullSpans: Array<[number, number]> = [];
  for (const match of fullMatches) {
    const start = match.index ?? 0;
    matchedFullSpans.push([start, start + match[0].length]);
    const year = Number.parseInt(match[1], 10);
    const month = Number.parseInt(match[2], 10);
    const day = Number.parseInt(match[3], 10);
    const built = buildValidLocalDate(year, month, day, now);
    if (!built) hasInvalid = true;
    register(built);
  }

  for (const match of text.matchAll(MONTH_DAY_RE)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const overlapsFull = matchedFullSpans.some(
      ([fullStart, fullEnd]) => start >= fullStart && end <= fullEnd,
    );
    if (overlapsFull) continue;
    const month = parseChineseOrArabicNumber(match[1]);
    const day = parseChineseOrArabicNumber(match[2]);
    if (month === null || day === null) {
      hasInvalid = true;
      continue;
    }
    let built = buildValidLocalDate(now.getFullYear(), month, day, now);
    if (!built) {
      hasInvalid = true;
      continue;
    }
    // Past-ledger heuristic: a month/day strictly in the future without a year refers to last year.
    const todayStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    ).getTime();
    const candidateStart = new Date(
      built.getFullYear(),
      built.getMonth(),
      built.getDate(),
    ).getTime();
    if (candidateStart > todayStart) {
      built = buildValidLocalDate(now.getFullYear() - 1, month, day, now);
    }
    register(built);
  }

  for (const match of text.matchAll(RELATIVE_WEEKDAY_RE)) {
    const weekWord = match[1];
    const targetIsoDay = WEEKDAY_MAP[match[2]];
    if (!targetIsoDay) continue;
    const currentIsoDay = now.getDay() === 0 ? 7 : now.getDay();
    const weekOffset = weekWord === "\u4e0a" ? -7 : 0;
    const dayDelta = targetIsoDay - currentIsoDay + weekOffset;
    const resolved = new Date(now.getTime());
    resolved.setDate(now.getDate() + dayDelta);
    register(resolved);
  }

  if (hasInvalid || candidates.size !== 1) return null;
  let resultMs = candidates.values().next().value ?? null;
  if (resultMs === null) return null;
  const period = periodFromEvidence(text);
  if (period !== null) {
    resultMs = atTimeOfDay(resultMs, period);
  }
  return resultMs;
}
