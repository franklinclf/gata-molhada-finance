import { normalizeName } from '../../core/names.ts';

/**
 * Parses `itemId:Label,itemId:Label`. The item id is the Pluggy item id AUVP reports as `item_id`, the label is the
 * institution name the owner uses in PLUGGY_ITEMS, so reconciliation sees one institution. The cut is at the first colon.
 */
export function parseAuvpLabels(value: string): Record<string, string> {
  const out: Record<string, string> = {};
  const parts = value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  for (const part of parts) {
    const cut = part.indexOf(':');
    const itemId = cut > 0 ? part.slice(0, cut).trim() : '';
    const label = cut > 0 ? part.slice(cut + 1).trim() : '';
    if (itemId === '' || label === '') throw new Error(`AUVP_LABELS: expected itemId:Label, got "${part}"`);
    if (Object.hasOwn(out, itemId)) throw new Error(`AUVP_LABELS: duplicate item id ${itemId}`);
    out[itemId] = label;
  }
  if (parts.length === 0) throw new Error('AUVP_LABELS: no labels found');
  return out;
}

/** Brazilian bank codes (COMPE) AUVP reports as `bank_code`, with the usual name of the institution. */
const BANK_CODES: Record<string, string> = {
  '001': 'Banco do Brasil',
  '033': 'Santander',
  '077': 'Inter',
  '104': 'Caixa',
  '197': 'Stone',
  '208': 'BTG Pactual',
  '212': 'Banco Original',
  '237': 'Bradesco',
  '260': 'Nubank',
  '290': 'PagBank',
  '336': 'C6 Bank',
  '341': 'Itaú',
  '380': 'PicPay',
  '422': 'Safra',
  '623': 'Banco Pan',
  '769': '99Pay',
  '748': 'Sicredi',
  '756': 'Sicoob',
};

/** Words of an account or connector name that point to an institution, as whole normalized words. */
const NAME_WORDS: Array<[string[], string]> = [
  [['itau', 'itaucard', 'personnalite', 'iti'], 'Itaú'],
  [['nubank', 'nu'], 'Nubank'],
  [['bradesco', 'bradescard'], 'Bradesco'],
  [['santander'], 'Santander'],
  [['inter'], 'Inter'],
  [['c6'], 'C6 Bank'],
  [['caixa'], 'Caixa'],
  [['picpay'], 'PicPay'],
  [['xp'], 'XP'],
  [['btg'], 'BTG Pactual'],
  [['sicoob'], 'Sicoob'],
  [['sicredi'], 'Sicredi'],
  [['safra'], 'Safra'],
  [['neon'], 'Neon'],
  [['mercadopago'], 'Mercado Pago'],
];

export type LabelOrigin = 'configured' | 'connector' | 'bank_code' | 'name' | 'sibling' | 'unknown';

export interface ItemHint {
  itemId: string;
  connectorId: string | null;
  /** From GET /items, often null. */
  connectorName: string | null;
  bankCodes: string[];
  /** Account names and external names of the item's visible accounts. */
  names: string[];
  /** Names of its bank accounts only (not cards): a card is named after the product, a bank account after the institution. */
  bankNames?: string[];
  /** The number in the connector's icon address (`.../603.svg`). A card connector (Bradescard) borrows the icon of its bank's connector (Bradesco, id 603). */
  iconId?: string | null;
}

function fromNames(names: string[]): string | null {
  for (const name of names) {
    const words = new Set(normalizeName(name).split(' '));
    for (const [keys, label] of NAME_WORDS) if (keys.some((k) => words.has(k))) return label;
  }
  return null;
}

/**
 * The institution label of one item. The explicit map wins. Without an entry the label is a best guess from the connector
 * name, the bank code or the account names, and the caller warns, because a guess that differs from the Pluggy label keeps
 * the same card from being matched across sources. An item nothing identifies gets "AUVP <start of the item id>".
 */
export function labelFor(hint: ItemHint, configured: Record<string, string>): { label: string; origin: LabelOrigin } {
  const explicit = configured[hint.itemId];
  if (explicit !== undefined) return { label: explicit, origin: 'configured' };

  const byConnector = hint.connectorName ? fromNames([hint.connectorName]) : null;
  if (byConnector) return { label: byConnector, origin: 'connector' };
  if (hint.connectorName) return { label: hint.connectorName, origin: 'connector' };

  for (const code of hint.bankCodes) {
    const label = BANK_CODES[code.padStart(3, '0')];
    if (label) return { label, origin: 'bank_code' };
  }
  const byName = fromNames(hint.names);
  if (byName) return { label: byName, origin: 'name' };
  // A payment institution is named after itself ("99PAY INSTITUICAO DE PAGAMENTO S.A."): its name without the legal words is the label.
  for (const name of hint.bankNames ?? []) {
    const short = withoutLegalWords(name);
    if (short !== null) return { label: short, origin: 'name' };
  }
  return { label: `AUVP ${hint.itemId.slice(0, 8)}`, origin: 'unknown' };
}

/** Words that only say what kind of company it is. */
const LEGAL_WORDS = new Set(['instituicao', 'instituicoes', 'de', 'do', 'da', 'pagamento', 'pagamentos', 'sa', 's', 'a', 'ltda', 'banco', 'sociedade', 'credito', 'financiamento', 'investimento', 'eireli', 'me', 'epp', 'conta', 'corrente', 'poupanca', 'pre', 'paga']);

/** The name of an institution without its legal words and punctuation, or null when nothing is left or it is too short to mean anything. */
export function withoutLegalWords(name: string): string | null {
  const kept = name
    .split(/[\s.\-–/,()]+/)
    .filter((word) => word !== '' && !LEGAL_WORDS.has(normalizeName(word)));
  const label = kept.join(' ').trim();
  return /\p{L}{2,}|\d.*\p{L}/u.test(label) ? label : null;
}

/**
 * The label of an item nothing identified, taken from another item of the same institution. A card connector shows the icon of its
 * bank's connector, so an item whose icon number is the connector number of an identified item (or that shares a connector or an icon
 * with one) belongs to that institution. Only items identified by something other than a guess at the owner's name count.
 */
export function siblingLabel(hint: ItemHint, others: Array<{ hint: ItemHint; label: string }>): string | null {
  for (const other of others) {
    if (other.hint.itemId === hint.itemId) continue;
    const sameConnector = hint.connectorId !== null && other.hint.connectorId === hint.connectorId;
    const iconIsConnector = hint.iconId != null && other.hint.connectorId === hint.iconId;
    const sameIcon = hint.iconId != null && other.hint.iconId === hint.iconId;
    if (sameConnector || iconIsConnector || sameIcon) return other.label;
  }
  return null;
}
