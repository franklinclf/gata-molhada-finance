/** Lowercase, accent-free, single-spaced text, used to compare names written differently by two sources. */
export function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Names that one bank goes by across sources: the issuer of a card and the bank it belongs to, or the long and short form of a name. */
const SAME_BANK: Record<string, string> = { bradescard: 'bradesco', 'btg pactual': 'btg', btgpactual: 'btg' };

export function institutionKey(institution: string): string {
  const key = normalizeName(institution);
  return SAME_BANK[key] ?? key;
}
