import type { Account, CaptureAccountMapping } from '@/db/schema';
import { accountMentions } from '@/features/transactions/natural-language/account-evidence';
import type { NaturalLanguageContext } from '@/features/transactions/natural-language/context';

export type AccountMatchTier = 'mapping' | 'card_last4' | 'wallet_alias' | 'unmatched';

export type AccountMatchResult = {
  matchedAccountId: string | null;
  tier: AccountMatchTier;
  needsAccount: boolean;
};

export type AccountMatchInput = {
  institution?: string | null;
  cardLast4?: string | null;
  walletHint?: string | null;
};

type MatchableAccount = Pick<Account, 'id' | 'name' | 'type' | 'currency' | 'archived'>;

const WALLET_ALIAS_TABLE: ReadonlyArray<{ test: RegExp; aliases: readonly string[] }> = [
  { test: /零钱通/, aliases: ['零钱通', '微信零钱'] },
  { test: /微信|零钱/, aliases: ['微信零钱', '微信', '零钱'] },
  { test: /花呗/, aliases: ['花呗'] },
  { test: /余额宝/, aliases: ['余额宝', '支付宝余额', '支付宝'] },
  { test: /支付宝/, aliases: ['支付宝余额', '支付宝'] },
  { test: /白条/, aliases: ['京东白条', '白条'] },
  { test: /云闪付/, aliases: ['云闪付'] },
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildAliasesForAccount(account: MatchableAccount): string[] {
  const aliases: string[] = [];
  for (const entry of WALLET_ALIAS_TABLE) {
    if (entry.test.test(account.name)) {
      for (const alias of entry.aliases) {
        if (!aliases.includes(alias)) aliases.push(alias);
      }
    }
  }
  return aliases;
}

/**
 * 4-tier deterministic account matcher:
 * 1. Explicit `capture_account_mappings` (institution-scoped cardLast4 > generic cardLast4 > walletHint > institution)
 * 2. Unique `cardLast4` match in active account name
 * 3. Unambiguous wallet alias matching reusing `accountMentions` from `account-evidence.ts`
 * 4. Unmatched (`needsAccount: true`)
 */
export function matchCaptureAccount(
  input: AccountMatchInput,
  accounts: readonly MatchableAccount[],
  mappings: readonly Pick<CaptureAccountMapping, 'matchKind' | 'institution' | 'matchKey' | 'accountId'>[],
): AccountMatchResult {
  const activeAccounts = accounts.filter((acc) => acc.archived === 0);
  const activeIds = new Set(activeAccounts.map((acc) => acc.id));
  const validMappings = mappings.filter((m) => activeIds.has(m.accountId));

  const institution = input.institution?.trim() ?? '';
  const cardLast4 = input.cardLast4?.trim() ?? '';
  const walletHint = input.walletHint?.trim() ?? '';

  // Tier 1: explicit saved mappings
  if (cardLast4) {
    const scoped = institution
      ? validMappings.find(
          (m) =>
            m.matchKind === 'card_last4' &&
            m.matchKey === cardLast4 &&
            m.institution.trim() === institution,
        )
      : undefined;
    const generic = validMappings.find(
      (m) => m.matchKind === 'card_last4' && m.matchKey === cardLast4 && m.institution.trim() === '',
    );
    const hit = scoped ?? generic;
    if (hit) {
      return { matchedAccountId: hit.accountId, tier: 'mapping', needsAccount: false };
    }
  }
  if (walletHint) {
    const hit = validMappings.find(
      (m) => m.matchKind === 'wallet_hint' && m.matchKey === walletHint,
    );
    if (hit) {
      return { matchedAccountId: hit.accountId, tier: 'mapping', needsAccount: false };
    }
  }
  if (institution) {
    const hit = validMappings.find(
      (m) => m.matchKind === 'institution' && m.matchKey === institution,
    );
    if (hit) {
      return { matchedAccountId: hit.accountId, tier: 'mapping', needsAccount: false };
    }
  }

  // Tier 2: unique cardLast4 in active account name
  if (cardLast4) {
    const pattern = new RegExp(`(?<!\\d)${escapeRegex(cardLast4)}(?!\\d)`);
    const hits = activeAccounts.filter((acc) => pattern.test(acc.name));
    if (hits.length === 1) {
      return { matchedAccountId: hits[0]!.id, tier: 'card_last4', needsAccount: false };
    }
  }

  // Tier 3: wallet alias matching reusing NL accountMentions evidence helper
  const hintText = [walletHint, institution].filter(Boolean).join(' ');
  if (hintText && activeAccounts.length > 0) {
    const context: NaturalLanguageContext = {
      now: new Date(0).toISOString(),
      accounts: activeAccounts.map((acc) => ({
        id: acc.id,
        name: acc.name,
        type: acc.type,
        currency: acc.currency,
        active: true,
        aliases: buildAliasesForAccount(acc),
      })),
      categories: [],
    };
    const mentions = accountMentions(hintText, context);
    const uniqueCandidateIds = new Set<string>();
    for (const mention of mentions) {
      if (mention.candidate_ids.length === 1) {
        uniqueCandidateIds.add(mention.candidate_ids[0]!);
      }
    }
    if (uniqueCandidateIds.size === 1) {
      const [accountId] = [...uniqueCandidateIds];
      return { matchedAccountId: accountId!, tier: 'wallet_alias', needsAccount: false };
    }
  }

  // Tier 4: unmatched
  return { matchedAccountId: null, tier: 'unmatched', needsAccount: true };
}
