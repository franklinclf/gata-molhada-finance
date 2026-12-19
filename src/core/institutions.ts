import { normalizeName } from './names.ts';

/** Words of an account, connector or institution name that point to a known institution, as whole normalized words. */
export const NAME_WORDS: Array<[string[], string]> = [
  [['itau', 'itaucard', 'personnalite', 'iti'], 'Itaú'],
  [['nubank', 'nu'], 'Nubank'],
  [['bradesco', 'bradescard'], 'Bradesco'],
  [['santander'], 'Santander'],
  [['inter'], 'Inter'],
  [['c6'], 'C6 Bank'],
  [['caixa'], 'Caixa'],
  [['picpay'], 'PicPay'],
  [['xp'], 'XP'],
  [['btg', 'btgpactual'], 'BTG Pactual'],
  [['sicoob'], 'Sicoob'],
  [['sicredi'], 'Sicredi'],
  [['safra'], 'Safra'],
  [['neon'], 'Neon'],
  [['mercadopago'], 'Mercado Pago'],
];

/** The known institution one of the names points to, or null. */
export function institutionFromNames(names: string[]): string | null {
  for (const name of names) {
    const words = new Set(normalizeName(name).split(' '));
    for (const [keys, label] of NAME_WORDS) if (keys.some((k) => words.has(k))) return label;
  }
  return null;
}
