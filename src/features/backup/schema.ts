import { z } from 'zod';
import { ACCOUNT_TYPES } from '@/db/account-types';
import { BACKUP_FORMAT } from '@/db/backup-version';

/**
 * 备份文件 zod 校验（zod v4）。
 *
 * 行 schema 与 src/db/schema.ts 的列一一对应（camelCase，与导出时 drizzle
 * select 的形状一致）。z.object 默认剥离未知键，恢复插入时天然干净。
 */

const accountRowSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  type: z.enum(ACCOUNT_TYPES),
  icon: z.string(),
  color: z.string(),
  initialBalance: z.int(),
  currency: z.string(),
  rateToBase: z.int(),
  includeInTotal: z.int(),
  sortOrder: z.number(),
  archived: z.int(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const categoryRowSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  type: z.enum(['expense', 'income', 'transfer']),
  icon: z.string(),
  color: z.string(),
  parentId: z.string().nullable(),
  sortOrder: z.number(),
  isPreset: z.int(),
  archived: z.int(),
});

const projectRowSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  icon: z.string(),
  color: z.string(),
  sortOrder: z.number(),
  archived: z.int(),
  /** 项目状态（v14 起存在；v13 及以前由升级链补 'active'） */
  status: z.enum(['active', 'completed']),
  /** 项目起止日期（v14 起存在；可空） */
  startDateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  endDateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  /** 项目预算（分，本位币 CNY；v14 起存在；可空） */
  budgetCents: z.int().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const transactionRowSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['expense', 'income', 'transfer']),
  amount: z.int(),
  currency: z.string(),
  exchangeRate: z.int(),
  amountBaseCents: z.int(),
  fee: z.int(),
  accountId: z.string().min(1),
  toAccountId: z.string().nullable(),
  toAmount: z.int().nullable(),
  categoryId: z.string().nullable(),
  projectId: z.string().nullable(),
  date: z.number(),
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string(),
  /** 交易标签（≤2 字短词，如「智能」）；v12 起存在，v11 及以前由升级链补 [] */
  tags: z.array(z.string()),
  recurringRuleId: z.string().nullable(),
  importBatchId: z.string().nullable(),
  fingerprint: z.string().nullable(),
  /** 分类归属来源（v11 起存在；v10 及以前由升级链补 'manual'） */
  categorySource: z.enum(['manual', 'rule', 'suggestion', 'nl', 'import']),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const budgetRowSchema = z.object({
  id: z.string().min(1),
  period: z.enum(['month', 'quarter', 'year']),
  categoryId: z.string().nullable(),
  amount: z.int(),
  alertPct: z.int(),
  enabled: z.int(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const recurringRuleRowSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  type: z.enum(['expense', 'income', 'transfer']),
  amount: z.int(),
  accountId: z.string().min(1),
  toAccountId: z.string().nullable(),
  categoryId: z.string().nullable(),
  note: z.string(),
  frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  interval: z.int(),
  anchor: z.int(),
  startDate: z.string(),
  endDate: z.string().nullable(),
  nextRunDate: z.string(),
  lastRunDate: z.string().nullable(),
  autoCreate: z.int(),
  enabled: z.int(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const importBatchRowSchema = z.object({
  id: z.string().min(1),
  adapterId: z.string(),
  sourceName: z.string(),
  importedAt: z.number(),
  txCount: z.int(),
  skippedCount: z.int(),
});

const importMappingRowSchema = z.object({
  id: z.string().min(1),
  adapterId: z.string(),
  kind: z.enum(['category', 'account']),
  sourceLabel: z.string(),
  targetId: z.string(),
});

const settingRowSchema = z.object({
  key: z.string().min(1),
  value: z.string(),
});

/** 自动分类规则（v11 起备份；用户创建的数据） */
const categorizationRuleRowSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  enabled: z.int(),
  position: z.number(),
  keyword: z.string(),
  matchType: z.enum(['expense', 'income', 'transfer']).nullable(),
  amountMin: z.int().nullable(),
  amountMax: z.int().nullable(),
  categoryId: z.string().min(1),
  matchCount: z.int(),
  lastMatchedAt: z.number().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const personalAssetRowSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  category: z.string(),
  icon: z.string(),
  color: z.string(),
  quantity: z.int().positive(),
  costCents: z.int(),
  status: z.enum(['holding', 'sold', 'disposed']),
  acquiredDateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  closedDateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  soldCents: z.int().nullable(),
  /** 出售对应的收入交易 id（v8 起存在；无则为 null） */
  soldTransactionId: z.string().nullable(),
  /* 分期购买（v9 起存在；非分期资产 periods=0，其余为默认值/空） */
  installmentPeriods: z.int(),
  installmentDownPaymentCents: z.int(),
  installmentInterestCents: z.int(),
  installmentAnnualRateScaled: z.int().nullable(),
  installmentFirstDueDateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  installmentAccountId: z.string().nullable(),
  installmentCategoryId: z.string().nullable(),
  installmentRuleId: z.string().nullable(),
  installmentAutoCreate: z.int(),
  installmentClosedDateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  installmentDownPaymentTransactionId: z.string().nullable(),
  note: z.string(),
  sourceTransactionId: z.string().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

/** 支付捕获账户映射（v13 起备份；device-local capture_inbox 不进备份） */
const captureAccountMappingRowSchema = z.object({
  id: z.string().min(1),
  matchKind: z.enum(['card_last4', 'wallet_hint', 'institution']),
  institution: z.string(),
  matchKey: z.string().min(1),
  accountId: z.string().min(1),
  createdAt: z.number(),
  updatedAt: z.number(),
});

/** 备份文件完整 schema（当前版本 = BACKUP_SCHEMA_VERSION 的数据形状） */
export const backupFileSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.int().positive(),
  appVersion: z.string(),
  exportedAt: z.string(),
  data: z.object({
    accounts: z.array(accountRowSchema),
    categories: z.array(categoryRowSchema),
    projects: z.array(projectRowSchema),
    transactions: z.array(transactionRowSchema),
    budgets: z.array(budgetRowSchema),
    recurringRules: z.array(recurringRuleRowSchema),
    importBatches: z.array(importBatchRowSchema),
    importMappings: z.array(importMappingRowSchema),
    settings: z.array(settingRowSchema),
    personalAssets: z.array(personalAssetRowSchema),
    categorizationRules: z.array(categorizationRuleRowSchema),
    captureAccountMappings: z.array(captureAccountMappingRowSchema),
  }),
});

export type BackupFile = z.infer<typeof backupFileSchema>;
export type BackupData = BackupFile['data'];

/**
 * 信封 schema：只校验 format 与 schemaVersion。
 * 恢复时先用它判定文件类型与版本，再走升级链，最后用 backupFileSchema 全量校验
 * （旧版本数据形状可能与当前 schema 不同，不能一上来就全量校验）。
 */
export const backupEnvelopeSchema = z.looseObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.int().positive(),
});
