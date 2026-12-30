import { db } from '@/db/client';
import { nlRecognitionSamples, type CategorySource } from '@/db/schema';
import { evalMoneyExpr } from '@/lib/calc';
import { dayjs } from '@/lib/date';
import { newId } from '@/lib/id';
import { parseMoneyToCents } from '@/lib/money';
import type { TxInput } from '../repository';
import type { TransactionFormDraft } from '../transaction-draft';
import type { ReviewItem, ReviewItemOutcome } from './review-items';

export type NLRecognitionInitialItem = {
  key: string;
  quote: string | null;
  draft: TransactionFormDraft;
  recognized: ReviewItem['recognized'];
  rule: ReviewItem['rule'];
  recommended: ReviewItem['recommended'];
  inferred: ReviewItem['inferred'];
  flags: ReviewItem['flags'];
};

export type NLRecognitionSavedEntry = {
  key: string;
  input: TxInput;
  changedFields: string[];
  accepted: boolean;
  categorySource: CategorySource;
};

export type NLRecognitionSamplePayload = {
  text: string;
  parseId: string;
  initialItems: readonly ReviewItem[];
  inputs: readonly TxInput[];
  outcomes: readonly ReviewItemOutcome[];
  keys: readonly string[]; // aligned with inputs/outcomes; saved item keys
};

export type NLRecognitionSample = {
  id: string;
  createdAt: number;
  text: string;
  parseId: string;
  initialItems: NLRecognitionInitialItem[];
  result: {
    initialCount: number;
    savedCount: number;
    acceptedDirectly: boolean;
    deletedKeys: string[];
    entries: NLRecognitionSavedEntry[];
  };
};

/** Compare a saved TxInput against the initial recognized draft in a stable field order. */
function changedFields(draft: TransactionFormDraft, input: TxInput): string[] {
  const initialAmount = evalMoneyExpr(draft.amountText);
  const feeText = draft.feeText.trim();
  const initialFee = feeText === '' ? 0 : parseMoneyToCents(draft.feeText);
  const fields: [string, boolean][] = [
    ['type', input.type !== draft.type],
    ['amount', input.amount !== initialAmount],
    ['currency', (input.currency ?? 'CNY') !== draft.currency],
    ['categoryId', (input.categoryId ?? null) !== (draft.categoryId ?? null)],
    ['accountId', input.accountId !== draft.accountId],
    ['toAccountId', (input.toAccountId ?? null) !== (draft.toAccountId ?? null)],
    [
      'date',
      dayjs(input.date).format('YYYY-MM-DD HH:mm') !==
        `${draft.dateText} ${draft.timeText}`,
    ],
    ['note', (input.note ?? '') !== draft.note.trim()],
    ['projectId', (input.projectId ?? null) !== (draft.projectId ?? null)],
    ['fee', (input.fee ?? 0) !== initialFee],
  ];
  return fields.filter(([, changed]) => changed).map(([name]) => name);
}

function copyInitialItem(item: ReviewItem): NLRecognitionInitialItem {
  return {
    key: item.key,
    quote: item.quote,
    draft: { ...item.draft, tags: [...item.draft.tags] },
    recognized: { ...item.recognized },
    rule: item.rule === null ? null : { ...item.rule },
    recommended: { ...item.recommended },
    inferred: { ...item.inferred },
    flags: { ...item.flags },
  };
}

export function buildNLRecognitionSample(
  args: NLRecognitionSamplePayload & { id?: string; now?: Date },
): NLRecognitionSample {
  const { text, parseId, initialItems, inputs, outcomes, keys } = args;
  if (
    inputs.length !== outcomes.length ||
    inputs.length !== keys.length
  ) {
    throw new Error(
      'NL recognition sample inputs/outcomes/keys must be aligned',
    );
  }
  const initialByKey = new Map(initialItems.map((item) => [item.key, item]));
  const entries: NLRecognitionSavedEntry[] = inputs.map((input, index) => {
    const key = keys[index]!;
    const initial = initialByKey.get(key);
    if (!initial) {
      throw new Error(`NL recognition sample key missing from initial items: ${key}`);
    }
    const changed = changedFields(initial.draft, input);
    return {
      key,
      input: { ...input, ...(input.tags ? { tags: [...input.tags] } : {}) },
      changedFields: changed,
      accepted: changed.length === 0,
      categorySource: input.categorySource ?? 'manual',
    };
  });
  const savedKeys = new Set(keys);
  const deletedKeys = initialItems
    .filter((item) => !savedKeys.has(item.key))
    .map((item) => item.key);
  const acceptedDirectly =
    deletedKeys.length === 0 &&
    entries.length === initialItems.length &&
    entries.every((entry) => entry.accepted);
  const now = args.now ?? new Date();
  return {
    id: args.id ?? newId(),
    createdAt: now.getTime(),
    text,
    parseId,
    initialItems: initialItems.map(copyInitialItem),
    result: {
      initialCount: initialItems.length,
      savedCount: entries.length,
      acceptedDirectly,
      deletedKeys,
      entries,
    },
  };
}

export async function recordNLRecognitionSample(
  sample: NLRecognitionSample,
): Promise<void> {
  await db.insert(nlRecognitionSamples).values({
    id: sample.id,
    createdAt: sample.createdAt,
    text: sample.text,
    parseId: sample.parseId,
    initialJson: JSON.stringify(sample.initialItems),
    resultJson: JSON.stringify(sample.result),
    initialCount: sample.result.initialCount,
    savedCount: sample.result.savedCount,
    acceptedDirectly: sample.result.acceptedDirectly ? 1 : 0,
  });
}
