/**
 * 备注 token 归一化与分词（纯函数，无 IO）。
 *
 * 供三处共用，保证「备注信号 / 纠偏权重 key / 规则候选 noteKey」口径一致：
 * - suggestions/model.ts 构建 noteTokenEntries 倒排索引与查询
 * - suggestions/calibration.ts 生成纠偏权重 key 与规则候选
 * - transactions/components/TransactionForm.tsx 记录纠偏事件
 */

/** 倒排索引最多保留的 token 数（按出现频次截断，控制 baseline 体积） */
export const MAX_NOTE_TOKENS = 600;
/** 单条备注最多产出的 token 数 */
export const MAX_TOKENS_PER_NOTE = 24;
export const MIN_NOTE_KEY_LENGTH = 2;
export const MAX_NOTE_KEY_LENGTH = 20;

/** 常见停用词：虚词 / 单位 / 通用交易词，不构成商户特征 */
const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'for',
  'from', 'with', 'by', 'is', 'are', 'was', 'were', 'be', 'been', 'it',
  'this', 'that', 'my', 'me', 'you',
  'de', 'la', 'el', 'y', 'en', 'con', 'para', 'por', 'un', 'una', 'los', 'las',
  '的', '了', '在', '和', '与', '及', '是', '有', '我', '你', '他', '她', '它',
  '这', '那', '个', '元', '块', '钱', '付', '款', '支付', '消费', '购买',
  '订单', '交易', '转账', '收入', '支出', '一个', '这个', '那个', '今天',
  '昨天', '明天', '上午', '下午', '晚上', '早上', '中午',
]);

/** NFKC + 小写 + 去数字/标点/符号，压缩空白；保留字母（含 CJK） */
function normalizeBase(note: string): string {
  return note
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[0-9\uFF10-\uFF19]+/g, ' ')
    .replace(/[^\p{L}\p{M}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function charLength(value: string): number {
  return Array.from(value).length;
}

/**
 * 归一化 noteKey（2–20 字符，空/纯数字/标点返回 null）。
 * 作为纠偏事件与规则候选的分组键；超长时截断到 20 字符以符合规则关键词上限。
 */
export function noteKeyFromNote(note: string): string | null {
  const base = normalizeBase(note);
  if (!base) return null;
  const key = Array.from(base).slice(0, MAX_NOTE_KEY_LENGTH).join('').trim();
  if (charLength(key) < MIN_NOTE_KEY_LENGTH) return null;
  return key;
}

/**
 * 备注分词：归一化精确商户 key（去空格）+ 空白词品牌 token + CJK 2–4 gram。
 * 去数字/标点/停用词，去重，单条上限 MAX_TOKENS_PER_NOTE，顺序确定。
 */
export function tokenizeNote(note: string): string[] {
  const base = normalizeBase(note);
  if (!base) return [];
  const tokens = new Set<string>();
  const add = (raw: string) => {
    if (tokens.size >= MAX_TOKENS_PER_NOTE) return;
    const token = raw.trim();
    if (!token || STOPWORDS.has(token)) return;
    const len = charLength(token);
    if (len < MIN_NOTE_KEY_LENGTH || len > MAX_NOTE_KEY_LENGTH) return;
    tokens.add(token);
  };

  // 1) 归一化精确商户 key（去空白）：瑞幸咖啡、luckincoffee
  add(base.replace(/\s+/g, ''));
  // 2) 保留空白的整句短语（便于多词品牌按原顺序命中）
  if (base.includes(' ')) add(base);

  // 3) 空白分隔词 + CJK 2–4 gram
  for (const word of base.split(' ')) {
    if (!word) continue;
    add(word);
    const runs = word.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g);
    if (!runs) continue;
    for (const run of runs) {
      const chars = Array.from(run);
      for (let n = 2; n <= 4; n += 1) {
        if (chars.length < n) continue;
        for (let i = 0; i + n <= chars.length; i += 1) {
          add(chars.slice(i, i + n).join(''));
        }
      }
    }
  }
  return [...tokens];
}

/** 金额分桶（本位币分，按数量级分档），用于纠偏权重 key */
export function amountBucketOf(amountCents: number): string {
  const cents = Math.abs(Math.round(Number.isFinite(amountCents) ? amountCents : 0));
  if (cents < 1000) return '0-10';
  if (cents < 3000) return '10-30';
  if (cents < 10000) return '30-100';
  if (cents < 30000) return '100-300';
  if (cents < 100000) return '300-1000';
  return '1000+';
}

/** 纠偏权重 key：token|amountBucket|categoryId */
export function correctionWeightKey(
  token: string,
  amountBucket: string,
  categoryId: string,
): string {
  return `${token}|${amountBucket}|${categoryId}`;
}
