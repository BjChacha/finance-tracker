import { getSetting, setSetting } from '@/db/settings';
import { todayKey } from '@/lib/date';

/**
 * 本地确定性「疑似项目」发现（纯离线、零模型调用）。
 *
 * 只扫描最近 180 天内未归集（projectId IS NULL）且非周期规则生成的交易，寻找三类高精度信号：
 * 1. 外币爆发：同一非本位币币种 ≥3 笔且相邻间隔 ≤4 天，窗口向两侧各扩 1 天以纳入机场/打车/机票等 CNY 消费；
 * 2. 出行/专题关键词爆发：7 天滑动窗口内 ≥3 笔命中出行/专题分类或备注关键词；
 * 3. 备注实体词聚类：30 天窗口内 ≥3 笔共享一个去停用词的 2–6 字实体词（如「装修」「云南」「搬家」「大阪」）。
 *
 * 重叠窗口会合并；已忽略的指纹记录在 settings['projects.dismissedClusters.v1']。
 */

export type ProjectClusterSignal = 'foreign_currency' | 'travel_event' | 'note_entity';

export type ClusterTransaction = {
  id: string;
  /** 'YYYY-MM-DD' */
  dateKey: string;
  type: string;
  /** 交易币种金额（分） */
  amount: number;
  /** 本位币金额（分） */
  amountBaseCents: number;
  currency: string;
  note: string;
  fee?: number;
  exchangeRate?: number;
  categoryId?: string | null;
  categoryName?: string | null;
  parentCategoryName?: string | null;
  projectId?: string | null;
  recurringRuleId?: string | null;
};

export type ProjectCluster = {
  /** 与 fingerprint 相同，可直接作为列表 key */
  id: string;
  fingerprint: string;
  /** 主信号（按优先级 foreign_currency > travel_event > note_entity） */
  signal: ProjectClusterSignal;
  signals: ProjectClusterSignal[];
  /** 确定性兜底名称；AI 可覆盖 */
  name: string;
  icon: string;
  color: string;
  startDateKey: string;
  endDateKey: string;
  /** 相对 cluster.startDateKey 的天偏移（0 起，含） */
  startDayOffset: number;
  endDayOffset: number;
  /** 外币行程的主币种（其他信号为 null） */
  currency: string | null;
  /** 触发实体词（如有） */
  token: string | null;
  transactionIds: string[];
  transactions: ClusterTransaction[];
  txCount: number;
  expenseBaseCents: number;
};

export type DetectClustersOptions = {
  /** 'YYYY-MM-DD'；缺省今天（本地时区） */
  today?: string;
  /** 已忽略的指纹（来自 settings['projects.dismissedClusters.v1']） */
  dismissedFingerprints?: readonly string[];
};

export const CLUSTER_LOOKBACK_DAYS = 180;
export const FOREIGN_CURRENCY_MIN_TX = 3;
export const FOREIGN_CURRENCY_MAX_GAP_DAYS = 4;
export const FOREIGN_CURRENCY_EXPAND_DAYS = 1;
export const TRAVEL_EVENT_MIN_TX = 3;
export const TRAVEL_EVENT_WINDOW_DAYS = 7;
export const NOTE_ENTITY_MIN_TX = 3;
export const NOTE_ENTITY_WINDOW_DAYS = 30;
export const NOTE_ENTITY_TOKEN_MIN_LEN = 2;
export const NOTE_ENTITY_TOKEN_MAX_LEN = 6;
export const DISMISSED_CLUSTERS_SETTING_KEY = 'projects.dismissedClusters.v1';
export const DISMISSED_CLUSTERS_MAX_ENTRIES = 300;

/** 出行/专题备注关键词（按需求固定） */
export const TRAVEL_EVENT_NOTE_RE =
  /酒店|机票|高铁|门票|旅游|旅行|装修|婚礼|搬家|考驾照|露营|滑雪|演出|演唱会/;
/** 出行/专题分类关键词（分类名/父分类名） */
export const TRAVEL_EVENT_CATEGORY_RE =
  /旅行|旅游|出行|交通|机票|火车|高铁|住宿|酒店|景点|门票|露营|户外|滑雪|运动|演出|娱乐|装修|家居|婚礼|婚庆|搬家|驾校|家装|建材/;

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SIGNAL_ORDER: readonly ProjectClusterSignal[] = [
  'foreign_currency',
  'travel_event',
  'note_entity',
];

/** 'YYYY-MM-DD' → 自 1970-01-01 起的天数；非法返回 null */
export function dateKeyToDayNumber(dateKey: string | null | undefined): number | null {
  if (typeof dateKey !== 'string') return null;
  const match = DATE_KEY_RE.exec(dateKey.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const utc = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(utc)) return null;
  return Math.floor(utc / 86_400_000);
}

export function dayNumberToDateKey(dayNumber: number): string {
  return new Date(dayNumber * 86_400_000).toISOString().slice(0, 10);
}

/** 交易计入项目支出的本位币金额（支出全额 + 转账手续费） */
export function clusterTransactionExpenseBaseCents(tx: ClusterTransaction): number {
  if (tx.type === 'expense') return tx.amountBaseCents;
  if (tx.type === 'transfer' && typeof tx.fee === 'number' && tx.fee > 0) {
    const rate = typeof tx.exchangeRate === 'number' && tx.exchangeRate > 0
      ? tx.exchangeRate
      : 1_000_000;
    return Math.round((tx.fee * rate) / 1_000_000);
  }
  return 0;
}

/** 由排序后的交易 id 计算稳定指纹（忽略规则变化，只关心归集了哪些交易） */
export function clusterFingerprint(transactionIds: readonly string[]): string {
  const normalized = Array.from(new Set(transactionIds)).sort();
  let hash = 2166136261;
  for (const id of normalized) {
    for (let index = 0; index < id.length; index++) {
      hash ^= id.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    hash ^= 31;
    hash = Math.imul(hash, 16777619);
  }
  return `pc_${(hash >>> 0).toString(36)}_${normalized.length}`;
}

export type ClusterNameInput = {
  signal: ProjectClusterSignal;
  currency?: string | null;
  token?: string | null;
  startDateKey: string;
};

/** 本地确定性命名（无 AI 或离线时的兜底） */
export function buildClusterFallbackName(input: ClusterNameInput): string {
  if (input.signal === 'foreign_currency') {
    return input.currency ? `外币行程 (${input.currency})` : '外币行程';
  }
  if (input.signal === 'travel_event') {
    const month = Number(input.startDateKey.slice(5, 7));
    return Number.isFinite(month) && month >= 1 && month <= 12
      ? `${month}月出行/专题`
      : '出行/专题';
  }
  return input.token ? `${input.token}专题` : '专题';
}

function clusterStyle(signal: ProjectClusterSignal): { icon: string; color: string } {
  if (signal === 'foreign_currency') return { icon: 'plane', color: '#3B82F6' };
  if (signal === 'travel_event') return { icon: 'party-popper', color: '#F97316' };
  return { icon: 'briefcase', color: '#8B5CF6' };
}

/* ------------------------------ 备注实体词抽取 ------------------------------ */

const HAN_RUN_RE = /[\u4e00-\u9fff]{2,}/g;
const NOTE_TOKEN_SCAN_MAX_CHARS = 120;
const ENTITY_STOP_CHARS_RE =
  /[的了是在和与及就也都很太还又再已把被给让对从到向于为以而但且并吗呢吧啊呀啦嘛哦]/g;

const ENTITY_STOPWORDS: readonly string[] = [
  // 时间
  '今天', '昨天', '明天', '后天', '上午', '下午', '中午', '晚上', '早上', '凌晨',
  '周末', '周一', '周二', '周三', '周四', '周五', '周六', '周日', '本月', '上月',
  // 餐饮/日常
  '午饭', '晚饭', '早饭', '午餐', '晚餐', '早餐', '夜宵', '吃饭', '外卖', '餐饮',
  '聚餐', '请客', '咖啡', '奶茶', '饮料', '零食', '水果', '蔬菜', '买菜', '超市',
  '便利店', '食堂', '餐厅', '饭店', '餐馆',
  // 出行通用
  '打车', '滴滴', '地铁', '公交', '出租', '加油', '停车', '高铁', '火车', '飞机',
  '机票', '车票', '过路费', '高速', '旅游', '旅行', '酒店', '民宿', '住宿', '景点',
  '景区', '门票', '出行', '交通', '行程', '出差', '演出', '演唱会', '滑雪场', '露营',
  // 生活账单
  '房租', '水电', '电费', '水费', '燃气', '物业', '宽带', '话费', '流量', '快递',
  '邮费', '物流', '购物', '淘宝', '京东', '拼多多', '美团', '饿了么', '抖音', '微信',
  '支付宝', '信用卡', '还款', '转账', '手续费', '充值', '会员', '订阅', '续费',
  '工资', '奖金', '红包', '礼金', '报销', '退款', '收入', '支出', '消费', '付款',
  '支付', '购买', '服务', '费用', '维修', '保养', '医疗', '医院', '挂号', '药店',
  '买药', '看病', '体检', '理发', '美容', '电影', '游戏', '健身',
];

/** 先按停用词/虚词切分，再生成 n-gram，避免「午饭外卖」拼出「饭外」这类跨词碎片。 */
const STOPWORD_SPLIT_RE = new RegExp(
  [...ENTITY_STOPWORDS]
    .sort((left, right) => right.length - left.length)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|'),
  'g',
);

/** 抽取备注里所有 2–6 字、去停用词的中文候选实体词 */
export function extractEntityTokens(note: string | null | undefined): Set<string> {
  const tokens = new Set<string>();
  if (!note) return tokens;
  const text = note.length > NOTE_TOKEN_SCAN_MAX_CHARS
    ? note.slice(0, NOTE_TOKEN_SCAN_MAX_CHARS)
    : note;
  const runs = text.match(HAN_RUN_RE);
  if (!runs) return tokens;
  for (const run of runs) {
    const segments = run
      .replace(STOPWORD_SPLIT_RE, '|')
      .replace(ENTITY_STOP_CHARS_RE, '|')
      .split('|');
    for (const segment of segments) {
      if (segment.length < NOTE_ENTITY_TOKEN_MIN_LEN) continue;
      for (let start = 0; start < segment.length; start++) {
        const maxLength = Math.min(NOTE_ENTITY_TOKEN_MAX_LEN, segment.length - start);
        for (let length = NOTE_ENTITY_TOKEN_MIN_LEN; length <= maxLength; length++) {
          tokens.add(segment.slice(start, start + length));
        }
      }
    }
  }
  return tokens;
}

/* -------------------------------- 主检测流程 -------------------------------- */

type RawCandidate = {
  signal: ProjectClusterSignal;
  startDay: number;
  endDay: number;
  currency: string | null;
  token: string | null;
  transactionIds: Set<string>;
};

type MergedCandidate = {
  startDay: number;
  endDay: number;
  ids: Set<string>;
  signals: Set<ProjectClusterSignal>;
  currencies: Set<string>;
  tokens: Set<string>;
  foreignCurrency: string | null;
};

export function detectProjectClusters(
  transactions: readonly ClusterTransaction[],
  options: DetectClustersOptions = {},
): ProjectCluster[] {
  const today = options.today ?? todayKey();
  const todayDay = dateKeyToDayNumber(today);
  if (todayDay === null) return [];
  const minDay = todayDay - CLUSTER_LOOKBACK_DAYS;
  const dismissed = new Set(options.dismissedFingerprints ?? []);

  const eligible: ClusterTransaction[] = [];
  for (const tx of transactions) {
    if (tx.projectId != null || tx.recurringRuleId != null) continue;
    const day = dateKeyToDayNumber(tx.dateKey);
    if (day === null || day < minDay || day > todayDay) continue;
    eligible.push(tx);
  }
  if (eligible.length < 3) return [];
  eligible.sort(
    (left, right) =>
      left.dateKey.localeCompare(right.dateKey) || left.id.localeCompare(right.id),
  );

  const dayById = new Map<string, number>();
  for (const tx of eligible) dayById.set(tx.id, dateKeyToDayNumber(tx.dateKey)!);

  const raw: RawCandidate[] = [];
  const pushCandidate = (
    signal: ProjectClusterSignal,
    startDay: number,
    endDay: number,
    transactionIds: Iterable<string>,
    currency: string | null = null,
    token: string | null = null,
  ) => {
    const ids = new Set<string>(transactionIds);
    if (ids.size < 3) return;
    raw.push({ signal, startDay, endDay, currency, token, transactionIds: ids });
  };

  /* 信号 1：外币爆发 */
  const byCurrency = new Map<string, ClusterTransaction[]>();
  for (const tx of eligible) {
    const currency = (tx.currency ?? '').trim().toUpperCase();
    if (!currency || currency === 'CNY') continue;
    const list = byCurrency.get(currency);
    if (list) list.push(tx);
    else byCurrency.set(currency, [tx]);
  }
  for (const [currency, list] of byCurrency) {
    if (list.length < FOREIGN_CURRENCY_MIN_TX) continue;
    let runStart = 0;
    for (let index = 1; index <= list.length; index++) {
      const previousDay = dayById.get(list[index - 1]!.id)!;
      const nextDay = index < list.length ? dayById.get(list[index]!.id)! : null;
      if (nextDay !== null && nextDay - previousDay <= FOREIGN_CURRENCY_MAX_GAP_DAYS) continue;
      const run = list.slice(runStart, index);
      if (run.length >= FOREIGN_CURRENCY_MIN_TX) {
        const startDay = dayById.get(run[0]!.id)! - FOREIGN_CURRENCY_EXPAND_DAYS;
        const endDay = dayById.get(run[run.length - 1]!.id)! + FOREIGN_CURRENCY_EXPAND_DAYS;
        const ids: string[] = [];
        for (const tx of eligible) {
          const day = dayById.get(tx.id)!;
          if (day >= startDay && day <= endDay) ids.push(tx.id);
        }
        pushCandidate('foreign_currency', startDay, endDay, ids, currency, null);
      }
      runStart = index;
    }
  }

  /* 信号 2：出行/专题分类或关键词爆发（7 天滑动窗口） */
  const travelHits: ClusterTransaction[] = [];
  for (const tx of eligible) {
    const categoryText = `${tx.parentCategoryName ?? ''} ${tx.categoryName ?? ''}`;
    if (TRAVEL_EVENT_NOTE_RE.test(tx.note ?? '') || TRAVEL_EVENT_CATEGORY_RE.test(categoryText)) {
      travelHits.push(tx);
    }
  }
  if (travelHits.length >= TRAVEL_EVENT_MIN_TX) {
    let index = 0;
    while (index < travelHits.length) {
      const startDay = dayById.get(travelHits[index]!.id)!;
      let last = index;
      while (
        last + 1 < travelHits.length &&
        dayById.get(travelHits[last + 1]!.id)! - startDay <= TRAVEL_EVENT_WINDOW_DAYS - 1
      ) {
        last++;
      }
      if (last - index + 1 >= TRAVEL_EVENT_MIN_TX) {
        const endDay = dayById.get(travelHits[last]!.id)!;
        const ids: string[] = [];
        for (const tx of eligible) {
          const day = dayById.get(tx.id)!;
          if (day >= startDay && day <= endDay) ids.push(tx.id);
        }
        pushCandidate('travel_event', startDay, endDay, ids);
        index = last + 1;
      } else {
        index++;
      }
    }
  }

  /* 信号 3：备注实体词聚类（30 天窗口） */
  const tokenEntries = new Map<string, { tx: ClusterTransaction; day: number }[]>();
  for (const tx of eligible) {
    const tokens = extractEntityTokens(tx.note);
    if (tokens.size === 0) continue;
    const day = dayById.get(tx.id)!;
    for (const token of tokens) {
      const entry = { tx, day };
      const list = tokenEntries.get(token);
      if (list) list.push(entry);
      else tokenEntries.set(token, [entry]);
    }
  }
  for (const [token, entries] of tokenEntries) {
    if (entries.length < NOTE_ENTITY_MIN_TX) continue;
    entries.sort(
      (left, right) => left.day - right.day || left.tx.id.localeCompare(right.tx.id),
    );
    let index = 0;
    while (index < entries.length) {
      const startDay = entries[index]!.day;
      let last = index;
      while (
        last + 1 < entries.length &&
        entries[last + 1]!.day - startDay <= NOTE_ENTITY_WINDOW_DAYS - 1
      ) {
        last++;
      }
      if (last - index + 1 >= NOTE_ENTITY_MIN_TX) {
        const endDay = entries[last]!.day;
        const ids = entries.slice(index, last + 1).map((entry) => entry.tx.id);
        pushCandidate('note_entity', startDay, endDay, ids, null, token);
        index = last + 1;
      } else {
        index++;
      }
    }
  }

  if (raw.length === 0) return [];

  /* 合并重叠窗口 */
  raw.sort((left, right) => left.startDay - right.startDay || left.endDay - right.endDay);
  const merged: MergedCandidate[] = [];
  for (const candidate of raw) {
    let target: MergedCandidate | null = null;
    for (const current of merged) {
      if (candidate.startDay <= current.endDay && candidate.endDay >= current.startDay) {
        target = current;
        break;
      }
    }
    if (!target) {
      target = {
        startDay: candidate.startDay,
        endDay: candidate.endDay,
        ids: new Set<string>(),
        signals: new Set<ProjectClusterSignal>(),
        currencies: new Set<string>(),
        tokens: new Set<string>(),
        foreignCurrency: null,
      };
      merged.push(target);
    }
    target.startDay = Math.min(target.startDay, candidate.startDay);
    target.endDay = Math.max(target.endDay, candidate.endDay);
    for (const id of candidate.transactionIds) target.ids.add(id);
    target.signals.add(candidate.signal);
    if (candidate.currency) {
      target.currencies.add(candidate.currency);
      if (candidate.signal === 'foreign_currency' && target.foreignCurrency === null) {
        target.foreignCurrency = candidate.currency;
      }
    }
    if (candidate.token) target.tokens.add(candidate.token);
  }
  // 合并后窗口可能因扩展而与下一段重叠，这里再做一次栈式归并，保证结果窗口两两不重叠。
  merged.sort((left, right) => left.startDay - right.startDay || left.endDay - right.endDay);
  const clean: MergedCandidate[] = [];
  for (const current of merged) {
    const previous = clean[clean.length - 1];
    if (previous && current.startDay <= previous.endDay) {
      previous.endDay = Math.max(previous.endDay, current.endDay);
      for (const id of current.ids) previous.ids.add(id);
      for (const signal of current.signals) previous.signals.add(signal);
      for (const currency of current.currencies) previous.currencies.add(currency);
      for (const token of current.tokens) previous.tokens.add(token);
      previous.foreignCurrency = previous.foreignCurrency ?? current.foreignCurrency;
    } else {
      clean.push(current);
    }
  }

  const clusters: ProjectCluster[] = [];
  for (const group of clean) {
    const txs = eligible.filter((tx) => group.ids.has(tx.id));
    if (txs.length < 3) continue;
    const fingerprint = clusterFingerprint(txs.map((tx) => tx.id));
    if (dismissed.has(fingerprint)) continue;
    const signals = SIGNAL_ORDER.filter((signal) => group.signals.has(signal));
    const signal = signals[0] ?? 'note_entity';
    const currency =
      signal === 'foreign_currency'
        ? group.foreignCurrency
        : group.foreignCurrency ?? (group.currencies.size > 0 ? [...group.currencies][0]! : null);
    const token =
      group.tokens.size > 0
        ? [...group.tokens].sort(
            (left, right) => right.length - left.length || left.localeCompare(right),
          )[0]!
        : null;
    const startDateKey = dayNumberToDateKey(group.startDay);
    const endDateKey = dayNumberToDateKey(group.endDay);
    const style = clusterStyle(signal);
    clusters.push({
      id: fingerprint,
      fingerprint,
      signal,
      signals,
      name: buildClusterFallbackName({ signal, currency, token, startDateKey }),
      icon: style.icon,
      color: style.color,
      startDateKey,
      endDateKey,
      startDayOffset: 0,
      endDayOffset: group.endDay - group.startDay,
      currency,
      token,
      transactionIds: txs.map((tx) => tx.id),
      transactions: txs,
      txCount: txs.length,
      expenseBaseCents: txs.reduce(
        (sum, tx) => sum + clusterTransactionExpenseBaseCents(tx),
        0,
      ),
    });
  }

  clusters.sort(
    (left, right) =>
      right.startDateKey.localeCompare(left.startDateKey) ||
      right.endDateKey.localeCompare(left.endDateKey) ||
      left.fingerprint.localeCompare(right.fingerprint),
  );
  return clusters;
}

/* ------------------------- 已忽略指纹持久化（settings） ------------------------- */

/** 读取已忽略的聚类指纹；无记录/损坏时返回 [] */
export async function readDismissedClusterFingerprints(): Promise<string[]> {
  try {
    const raw = await getSetting<unknown>(DISMISSED_CLUSTERS_SETTING_KEY);
    if (!Array.isArray(raw)) return [];
    return raw.filter((value): value is string => typeof value === 'string' && value.length > 0);
  } catch {
    return [];
  }
}

/** 记录一个被忽略的聚类指纹（去重、截断）并返回最新列表 */
export async function dismissClusterFingerprint(fingerprint: string): Promise<string[]> {
  const current = await readDismissedClusterFingerprints();
  if (current.includes(fingerprint)) return current;
  const next = [...current, fingerprint].slice(-DISMISSED_CLUSTERS_MAX_ENTRIES);
  try {
    await setSetting(DISMISSED_CLUSTERS_SETTING_KEY, next);
  } catch {
    // 持久化失败不影响本次隐藏：下次扫描仍会提示，但绝不静默写坏账本。
  }
  return next;
}
