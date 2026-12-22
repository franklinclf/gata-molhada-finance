/**
 * What the owner can choose to take from each connection. A source can be good at one thing and poor at another (one reads cards well and
 * investments badly), so each connection (source and item) lists the products it is *not* used for. Everything else is read and shown.
 */
export const PRODUCTS = ['accounts', 'cards', 'investments', 'loans'] as const;
export type Product = (typeof PRODUCTS)[number];

export const PRODUCT_NAMES: Record<Product, string> = { accounts: 'Contas', cards: 'Cartões', investments: 'Investimentos', loans: 'Empréstimos' };

/** Setting that holds the choices: `{ "<source>|<item>": ["cards", ...] }`, the products left out. A connection that is not there uses all of them. */
export const PRODUCTS_KEY = 'source_products';

export const productsKeyOf = (sourceId: string, itemId: string): string => `${sourceId}|${itemId}`;

/** Bank and savings accounts are "accounts"; a credit card, with its bills and purchases, is "cards". */
export const productOfAccount = (kind: string): Product => (kind === 'credit_card' ? 'cards' : 'accounts');

export function parseExclusions(raw: string | null): Map<string, Set<Product>> {
  const out = new Map<string, Set<Product>>();
  if (raw === null) return out;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return out;
    for (const [key, value] of Object.entries(parsed)) {
      const left = Array.isArray(value) ? value.filter((p): p is Product => (PRODUCTS as readonly unknown[]).includes(p)) : [];
      if (left.length > 0) out.set(key, new Set(left));
    }
  } catch {
    // A damaged setting leaves everything in use.
  }
  return out;
}

/** The products left out of the connections of one source, by item id. */
export function exclusionsOf(raw: string | null, sourceId: string): Map<string, Set<Product>> {
  const out = new Map<string, Set<Product>>();
  for (const [key, set] of parseExclusions(raw)) {
    const cut = key.indexOf('|');
    if (cut > 0 && key.slice(0, cut) === sourceId) out.set(key.slice(cut + 1), set);
  }
  return out;
}
