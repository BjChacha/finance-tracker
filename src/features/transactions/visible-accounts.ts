export const VISIBLE_ACCOUNT_COUNT = 4;

export function buildVisibleAccounts<T extends { id: string }>(
  accounts: readonly T[],
  count: number,
  selectedId: string | null,
): T[] {
  const prefix = accounts.slice(0, Math.max(0, count));
  if (!selectedId || prefix.length === 0) return prefix;

  const selected = accounts.find((account) => account.id === selectedId);
  if (!selected || prefix.some((account) => account.id === selected.id)) return prefix;
  return [...prefix.slice(0, -1), selected];
}

export function filterAccountsByQuery<T extends { name: string }>(
  accounts: readonly T[],
  query: string,
): T[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...accounts];
  return accounts.filter((account) => account.name.toLowerCase().includes(normalized));
}
