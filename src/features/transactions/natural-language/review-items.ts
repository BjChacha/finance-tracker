import type { CategorySource } from '@/db/schema';
import { resolveExchangeRate } from '@/features/currency/exchange-rate';
import {
  predictActiveProject,
  type AutoTagProject,
  type ProjectAutoTagStats,
} from '@/features/projects/auto-tag';
import { matchTransaction, type MatchableRule } from '@/features/rules/model';
import {
  recommendTransaction,
  type Baseline,
} from '@/features/suggestions/model';
import { dayjs } from '@/lib/date';
import { formatCents, RATE_SCALE, toBaseCents } from '@/lib/money';
import type { TxInput } from '../repository';
import { SMART_TAG } from '../tags';
import type { TransactionFormDraft } from '../transaction-draft';
import {
  buildTransactionInput,
  type TransactionValidationError,
} from '../transaction-input';
import type { NaturalLanguageContext } from './context';
import type { NaturalLanguageParsedItem } from './parser';

export type ReviewItem = {
  /** `${parseId}:${index}`（组件用 `review-item-${key}` testID） */
  key: string;
  /** `natural-language:${parseId}:${index}` */
  clientTag: string;
  quote: string | null;
  draft: TransactionFormDraft;
  recognized: {
    categoryId: string | null;
    accountId: string | null;
    toAccountId: string | null;
  };
  rule: { ruleId: string; categoryId: string } | null;
  recommended: {
    categoryId: string | null;
    accountId: string | null;
    toAccountId: string | null;
  };
  inferred: { account: boolean; toAccount: boolean };
  flags: { dateNeedsConfirmation: boolean; directionNeedsConfirmation: boolean };
};

export type ReviewItemIssue =
  | 'date_confirmation_required'
  | 'amount_required'
  | 'category_required'
  | 'destination_required'
  | 'account_required'
  | 'same_transfer_account'
  | 'invalid_fee'
  | 'invalid_date';

const ISSUE_ORDER: readonly ReviewItemIssue[] = [
  'date_confirmation_required',
  'amount_required',
  'category_required',
  'destination_required',
  'account_required',
  'same_transfer_account',
  'invalid_fee',
  'invalid_date',
];

export type BuildReviewItemsInput = {
  items: readonly NaturalLanguageParsedItem[];
  context: NaturalLanguageContext;
  baseline: Baseline;
  rules: readonly (MatchableRule & { id: string; categoryId: string | null })[];
  parseId: string;
  now: Date;
  rates: Readonly<Record<string, number>>;
  /** 活跃项目（用于一句话识别后的确定性项目预选；缺省不影响既有行为） */
  activeProjects?: readonly ReviewActiveProject[];
};

export type ReviewActiveProject = AutoTagProject & ProjectAutoTagStats;

/** 报告给表单/统计字段时使用的阻塞项映射。 */
function issueFromValidationError(
  error: TransactionValidationError,
  draft: TransactionFormDraft,
): ReviewItemIssue {
  switch (error) {
    case 'invalidAmount':
      return 'amount_required';
    case 'needCategory':
      return 'category_required';
    case 'needAccount':
      return draft.type === 'transfer' && !draft.toAccountId
        ? 'destination_required'
        : 'account_required';
    case 'sameAccount':
      return 'same_transfer_account';
    case 'invalidFee':
      return 'invalid_fee';
    case 'invalidDate':
      return 'invalid_date';
  }
}

/**
 * 把逐条校验结果构建成审批条目：保留可确认的识别字段、应用规则/统计推荐，
 * 并生成唯一幂等键。类型缺失的条目被丢弃，但下标仍按源数组计算。
 */
export function buildReviewItems(input: BuildReviewItemsInput): ReviewItem[] {
  const { items, context, baseline, rules, parseId, now, rates, activeProjects } = input;
  const today = dayjs(now).format('YYYY-MM-DD');
  const result: ReviewItem[] = [];

  items.forEach((item, index) => {
    const { preview } = item;
    if (preview.type === null) return;
    const type = preview.type;
    const { issues, violations, accountEvidence } = preview;
    const confirmationFields = accountEvidence.confirmationFields;
    const inferredFields = accountEvidence.inferredFields;

    const categoryId = violations.includes('category_type_mismatch')
      ? null
      : preview.categoryId;
    // confirmationFields 优先于 inferredFields（转账桥接冲突时视为待确认并清空）。
    const sourceFlagged =
      issues.includes('account_confirmation_required') ||
      violations.includes('account_ambiguous') ||
      violations.includes('same_transfer_account') ||
      confirmationFields.includes('account');
    const accountId = sourceFlagged ? null : preview.accountId;
    const destinationFlagged =
      issues.includes('to_account_confirmation_required') ||
      violations.includes('to_account_ambiguous') ||
      violations.includes('same_transfer_account') ||
      confirmationFields.includes('to_account');
    const toAccountId =
      type === 'transfer' && !destinationFlagged ? preview.toAccountId : null;

    const flags = {
      dateNeedsConfirmation: preview.dateMs === null,
      directionNeedsConfirmation:
        issues.includes('account_direction_confirmation_required') ||
        issues.includes('to_account_direction_confirmation_required'),
    };
    const inferred = {
      account:
        accountId !== null &&
        inferredFields.includes('account') &&
        !confirmationFields.includes('account'),
      toAccount:
        toAccountId !== null &&
        inferredFields.includes('to_account') &&
        !confirmationFields.includes('to_account'),
    };

    const dateMs = preview.dateMs ?? now.getTime();
    const draft: TransactionFormDraft = {
      type,
      amountText:
        preview.amountCents != null
          ? formatCents(preview.amountCents, { grouping: false })
          : '',
      feeText: '',
      accountId,
      toAccountId,
      categoryId,
      projectId: null,
      dateText: dayjs(dateMs).format('YYYY-MM-DD'),
      timeText: dayjs(dateMs).format('HH:mm'),
      dateSelected: !flags.dateNeedsConfirmation,
      note: preview.note,
      tags: [SMART_TAG],
      currency: preview.currency,
      categorySource: categoryId !== null ? 'nl' : null,
    };

    const allowedCategoryIds = new Set(
      context.categories
        .filter((row) => row.type === type && !row.archived)
        .map((row) => row.id),
    );

    let rule: ReviewItem['rule'] = null;
    if (draft.categoryId === null) {
      const matched = matchTransaction(rules, {
        type,
        amount: preview.amountCents ?? Number.MAX_SAFE_INTEGER,
        note: preview.note,
      });
      // 缺分类的规则即使命中也不生效，退回统计推荐。
      const matchedCategoryId = matched?.categoryId ?? null;
      if (
        matched &&
        matchedCategoryId !== null &&
        allowedCategoryIds.has(matchedCategoryId)
      ) {
        draft.categoryId = matchedCategoryId;
        draft.categorySource = 'rule';
        rule = { ruleId: matched.id, categoryId: matchedCategoryId };
      }
    }

    const recommended: ReviewItem['recommended'] = {
      categoryId: null,
      accountId: null,
      toAccountId: null,
    };
    const needsRecommendation =
      draft.categoryId === null ||
      draft.accountId === null ||
      (type === 'transfer' && draft.toAccountId === null);
    if (needsRecommendation) {
      const baseAmount =
        preview.amountCents == null
          ? 0
          : toBaseCents(
              preview.amountCents,
              resolveExchangeRate(preview.currency, rates),
            );
      const clock = preview.dateMs !== null ? new Date(preview.dateMs) : now;
      // 仅固定真正确定的字段；缺省字段必须省略，让推荐函数自行预测。
      const fixed: {
        categoryId?: string;
        accountId?: string;
        toAccountId?: string;
      } = {};
      if (draft.categoryId !== null) fixed.categoryId = draft.categoryId;
      if (draft.accountId !== null) fixed.accountId = draft.accountId;
      if (type === 'transfer' && draft.toAccountId !== null)
        fixed.toAccountId = draft.toAccountId;
      const suggestion = recommendTransaction(baseline, {
        type,
        amountBaseCents: baseAmount,
        currency: preview.currency,
        today,
        hour: clock.getHours(),
        weekday: clock.getDay(),
        fixed,
        allowed: {
          categoryIds: allowedCategoryIds,
          accountIds: new Set(context.accounts.map((row) => row.id)),
        },
      });
      if (draft.categoryId === null && suggestion.categoryId !== null) {
        draft.categoryId = suggestion.categoryId;
        draft.categorySource = 'suggestion';
        recommended.categoryId = suggestion.categoryId;
      }
      if (draft.accountId === null && suggestion.accountId !== null) {
        draft.accountId = suggestion.accountId;
        recommended.accountId = suggestion.accountId;
      }
      if (
        type === 'transfer' &&
        draft.toAccountId === null &&
        suggestion.toAccountId !== null
      ) {
        draft.toAccountId = suggestion.toAccountId;
        recommended.toAccountId = suggestion.toAccountId;
      }
    }

    // 活跃项目确定性预选（零模型调用）：日期落在项目周期、外币主币种或备注含项目名。
    if (activeProjects && activeProjects.length > 0) {
      const projectStats = new Map<string, ProjectAutoTagStats>();
      for (const project of activeProjects) projectStats.set(project.id, project);
      const predicted = predictActiveProject(activeProjects, {
        dateKey: draft.dateText,
        currency: draft.currency,
        note: draft.note,
        projectStats,
      });
      if (predicted) draft.projectId = predicted.id;
    }

    result.push({
      key: `${parseId}:${index}`,
      clientTag: `natural-language:${parseId}:${index}`,
      quote: item.quote,
      draft,
      recognized: { categoryId, accountId, toAccountId },
      rule,
      recommended,
      inferred,
      flags,
    });
  });

  return result;
}

/** 基于当前草稿（实时快照）推导阻塞项，按固定顺序返回。 */
export function reviewItemIssues(item: ReviewItem): ReviewItemIssue[] {
  const { draft, flags } = item;
  const issues = new Set<ReviewItemIssue>();
  if (flags.dateNeedsConfirmation && !draft.dateSelected)
    issues.add('date_confirmation_required');
  const result = buildTransactionInput({
    ...draft,
    exchangeRate: RATE_SCALE,
    clientTag: null,
  });
  if (result.error !== null) {
    if (
      result.error === 'needAccount' &&
      draft.type === 'transfer' &&
      !draft.accountId &&
      !draft.toAccountId
    ) {
      // 转账两端都缺时分别报告，避免只显示「缺转入账户」误导
      issues.add('destination_required');
      issues.add('account_required');
    } else {
      issues.add(issueFromValidationError(result.error, draft));
    }
  }
  return ISSUE_ORDER.filter((issue) => issues.has(issue));
}

export type ReviewItemOutcome = {
  suggestionOffered: boolean;
  suggestionAccepted: boolean;
  nlOffered: boolean;
  nlAccepted: boolean;
  ruleId: string | null;
};

export type ReviewSaveBuild =
  | { ok: true; inputs: TxInput[]; outcomes: ReviewItemOutcome[] }
  | {
      ok: false;
      key: string;
      error: TransactionValidationError | 'date_confirmation_required';
    };

function resolveCategorySource(item: ReviewItem): CategorySource {
  const { draft, recognized, rule, recommended } = item;
  if (draft.categoryId !== null && recognized.categoryId === draft.categoryId)
    return 'nl';
  if (draft.categoryId !== null && rule?.categoryId === draft.categoryId)
    return 'rule';
  if (
    draft.categoryId !== null &&
    recommended.categoryId === draft.categoryId
  )
    return 'suggestion';
  return 'manual';
}

/** 批量保存前生成全部输入与命中率统计口径；任一阻塞即返回首个失败条目。 */
export function buildReviewSave(
  items: readonly ReviewItem[],
  rates: Readonly<Record<string, number>>,
): ReviewSaveBuild {
  const inputs: TxInput[] = [];
  const outcomes: ReviewItemOutcome[] = [];
  for (const item of items) {
    const { draft, flags, key } = item;
    if (flags.dateNeedsConfirmation && !draft.dateSelected)
      return { ok: false, key, error: 'date_confirmation_required' };
    const exchangeRate = resolveExchangeRate(draft.currency, rates);
    const built = buildTransactionInput({
      ...draft,
      exchangeRate,
      clientTag: item.clientTag,
    });
    if (built.error !== null)
      return { ok: false, key, error: built.error };
    const categorySource = resolveCategorySource(item);
    inputs.push({
      ...built.input,
      categorySource,
      clientTag: item.clientTag,
      tags: draft.tags,
    });
    outcomes.push({
      suggestionOffered: item.recommended.categoryId !== null,
      suggestionAccepted: categorySource === 'suggestion',
      nlOffered: item.recognized.categoryId !== null,
      nlAccepted: categorySource === 'nl',
      ruleId:
        categorySource === 'rule' && item.rule ? item.rule.ruleId : null,
    });
  }
  return { ok: true, inputs, outcomes };
}
