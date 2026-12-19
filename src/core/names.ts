/** Lowercase, accent-free, single-spaced text, used to compare names written differently by two sources. */
export function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Words that make a name one bank across sources: the issuer of a card and the bank it belongs to, or the long and short form of a name ("BTG", "BTGPactual", "BTGPactual Investimentos"). */
const BANK_WORDS: Record<string, string> = { bradescard: 'bradesco', btgpactual: 'btg', btg: 'btg' };

export function institutionKey(institution: string): string {
  const key = normalizeName(institution);
  for (const word of key.split(' ')) if (BANK_WORDS[word] !== undefined) return BANK_WORDS[word];
  return key;
}
