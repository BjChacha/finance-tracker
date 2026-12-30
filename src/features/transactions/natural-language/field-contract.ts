import {
  mapNaturalLanguageContext,
  type NaturalLanguageContext,
  type NaturalLanguageTransactionType,
} from "./context";
import {
  naturalLanguageAmountCandidates,
  splitNaturalLanguageAmounts,
} from "./money";
import { parseModelBatchFields } from "./strict-json";
import { SUPPORTED_TRANSACTION_CURRENCIES } from "./currency-evidence";

const TYPES: readonly NaturalLanguageTransactionType[] = [
  "expense",
  "income",
  "transfer",
];
const MAX_INPUT_CHARACTERS = 500;
const MAX_NOTE_CHARACTERS = 24;
const MAX_QUOTE_CHARACTERS = 300;

export type DecodedTransactionItem = {
  type: NaturalLanguageTransactionType | null;
  amount: string | null;
  amountCents: number | null;
  currency: string | null;
  /** 已映射回真实 id */
  category: string | null;
  /** 已映射回真实 id */
  account: string | null;
  /** 已映射回真实 id */
  to_account: string | null;
  note: string | null;
  quote: string | null;
};

/** The note is a model refinement, never the raw sentence: reject control characters and cap it. */
function refineNote(value: string | null): string | null {
  if (value === null) return null;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return Array.from(cleaned).slice(0, MAX_NOTE_CHARACTERS).join("").trim();
}

/**
 * quote 必须是原文的逐字连续片段：清理控制字符、trim、截断到 300 code points 后
 * 再校验是否存在于原文；不存在则置 null（校验退回全文）。
 */
function refineQuote(value: string | null, original: string): string | null {
  if (value === null) return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (!cleaned) return null;
  const bounded = Array.from(cleaned)
    .slice(0, MAX_QUOTE_CHARACTERS)
    .join("")
    .trim();
  if (!bounded) return null;
  return original.includes(bounded) ? bounded : null;
}

/**
 * Candidate snapshot plus a lenient decoder for one remote completion.
 *
 * The decoder never fabricates identifiers: a value outside the request-local candidate set is
 * dropped to null, so business validation reports the field as missing instead of trusting the
 * model. Amount omission is the one derived case — when the item's own evidence text contains
 * exactly one amount candidate, that candidate's cents fill in.
 */
export function createFieldContract(
  text: string,
  context: NaturalLanguageContext,
) {
  if (!text.trim() || Array.from(text).length > MAX_INPUT_CHARACTERS)
    throw new Error("Expected 1 to 500 characters");
  const mapping = mapNaturalLanguageContext(context);
  const { candidates } = splitNaturalLanguageAmounts(
    text,
    naturalLanguageAmountCandidates(text),
  );
  const amountIds = candidates.map((row) => row.id);

  /**
   * 模型直出的金额（分）。wire 契约只允许字符串，所以这里是形如 "1437" 的整数字符串。
   * 超出 9 位或 ≤ 0 一律视为没给：这些形状不可能是诚实的金额，留着只会污染账本。
   */
  function modelCents(raw: string | null | undefined): number | null {
    if (raw == null) return null;
    const trimmed = raw.trim();
    if (!/^[0-9]{1,9}$/.test(trimmed)) return null;
    const cents = Number(trimmed);
    return cents > 0 ? cents : null;
  }

  function oneOf(value: string | null, allowed: readonly string[]) {
    if (value === null) return null;
    return allowed.includes(value) ? value : null;
  }

  /** 证据片段内恰有一个金额候选时，用它的分值作为缺省金额。 */
  function uniqueEvidenceCents(evidence: string): number | null {
    const { candidates: evidenceCandidates } = splitNaturalLanguageAmounts(
      evidence,
      naturalLanguageAmountCandidates(evidence),
    );
    return evidenceCandidates.length === 1
      ? evidenceCandidates[0]!.cents
      : null;
  }

  function decodeItem(
    raw: Record<string, string | null>,
  ): DecodedTransactionItem | null {
    const type = oneOf(raw.type ?? null, TYPES);
    // 条目必须有可判定的 type；未知或缺失 type 的条目丢弃。
    if (type === null) return null;
    const quote = refineQuote(raw.quote ?? null, text);
    const evidence = quote ?? text;
    const amount = oneOf(raw.amount ?? null, amountIds);
    // 只有未给出 amountCents（缺省或 null）时才按条目证据推导；模型显式给出非法值
    // （"0"、"-1437"、"14.37" 等）视为没给可用金额，保持 null，不偷偷用候选替代。
    const amountCents =
      raw.amountCents == null
        ? uniqueEvidenceCents(evidence)
        : modelCents(raw.amountCents);
    // 币种白名单：模型只能从支持币种里选；乱填/小写形态先归一化再校验
    const modelCurrency =
      raw.currency == null ? null : raw.currency.trim().toUpperCase();
    return {
      type: type as NaturalLanguageTransactionType,
      amount,
      amountCents,
      currency: oneOf(modelCurrency, SUPPORTED_TRANSACTION_CURRENCIES),
      category:
        raw.category == null
          ? null
          : (mapping.reverse.categories.get(raw.category) ?? null),
      account:
        raw.account == null
          ? null
          : (mapping.reverse.accounts.get(raw.account) ?? null),
      to_account:
        raw.to_account == null
          ? null
          : (mapping.reverse.accounts.get(raw.to_account) ?? null),
      note: refineNote(raw.note ?? null),
      quote,
    };
  }

  function decodeTransactions(response: string): DecodedTransactionItem[] {
    const rows = parseModelBatchFields(response);
    const items: DecodedTransactionItem[] = [];
    for (const raw of rows) {
      const item = decodeItem(raw);
      if (item) items.push(item);
    }
    return items;
  }

  return { decodeTransactions, candidates, context: mapping.context };
}
