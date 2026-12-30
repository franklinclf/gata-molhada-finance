import { dayNumber } from '../core/dates.ts';
import { normalizeName } from '../core/names.ts';

/**
 * What a transaction is for the arithmetic, apart from what it is called on screen:
 * - card_payment: money that pays a card bill (the credit on the card, or the debit on the bank account),
 * - own_transfer: a move between the user's own accounts,
 * - investment: money put into or taken out of an investment,
 * - loan_payment: a debit that pays an installment of a loan the owner registered (set in scope.ts, never from the text).
 * None of these is spending or income. The role comes from what the source said (its own category and the text), because
 * those are facts. The category shown on screen can be changed by an AI or by the user for display, and must not
 * change a bill from paid to overdue.
 */
export type Role = 'card_payment' | 'own_transfer' | 'investment' | 'loan_payment';

const SOURCE_CATEGORY: Array<[RegExp, Role]> = [
  [/pagamento de cartao|credit card payment|pagamento de fatura|pagamento recebido/, 'card_payment'],
  [/mesma titularidade|same person transfer/, 'own_transfer'],
  [/investiment|investment/, 'investment'],
];

const DESCRIPTION: Array<[RegExp, Role]> = [
  // Itaú shows a card bill paid with the account balance as "PAGAMENTO COM SALDO", a credit on the card.
  [/^(pagamento recebido|pagto por deb|pagamento de fatura|credit card payment|pagamento fatura|gastos cartao de credito|pagamento com saldo)/, 'card_payment'],
  // A card bill paid from the bank account: the bank names the issuer (Bradescard's bills go to "BANCO IBI").
  [/^(pagto eletron cobranca banco (bradescard|ibi)|pagamento efetuado banco ibi)/, 'card_payment'],
  // A bill paid twice leaves a credit balance that the bank sends back to the account ("DEVOLUCAO SALDO CREDOR" on Itaú):
  // a debit on the card that undoes a payment, not a purchase.
  [/^devolucao (de )?saldo credor/, 'card_payment'],
  [/^(transferencia mesma titularidade)/, 'own_transfer'],
  // Nubank lends card limit as cash in the checking account and charges it back in card installments. The cash is spent
  // from the account and counted there, so the installments repay a loan between the owner's own products: they stay in
  // the bill, but are not spending a second time.
  [/^saldo adicionado na (sua )?conta/, 'own_transfer'],
  // A cashback, points or miles "resgate" is a reward, not money taken out of an investment.
  [/^(aplicacao|resgate(?! de (cashback|pontos|milhas)))\b/, 'investment'],
];

/**
 * Buying or selling a security, a bond or crypto, or a broker's own movements. The words say it, whatever label the source put on it:
 * a bank may call a purchase "Shopping", and a broker labels a Treasury purchase "Same person transfer".
 */
const INVESTMENT_TEXT = /tesouro direto|provisao de compra|^(emissao|venda|compra|resgate|vencimento|aplicacao) (cdb|rdb|lci|lca|lc|lf|cri|cra|debenture)\b|(compra|venda) de renda (variavel|fixa)|(compra|venda) de cripto|valor recebido de investimentos|\bliq bolsa\b|\bcor (itaucor )?(liquidacao|operacoes b3)\b|conta remunerada|aplicacao automatica|\b(piggybank|cofrinhos?)\b/;

/** A piggy bank (99Pay's cofrinho) sits inside the account's own balance, and the source lists the money going into it as a credit. */
export function isPiggybank(description: string): boolean {
  return /\b(piggybank|cofrinhos?)\b/.test(normalizeName(description));
}

/**
 * True when an investment transaction is money put in, false when it is money taken out. Everywhere else a debit is the application. A piggy
 * bank lists both what goes in and what comes out as credits, so the source's operation (APLICACAO or RESGATE) says which it was; without one
 * the credit is read as money put in.
 */
export function isApplication(t: { description: string; amount: number; operation?: string | null }): boolean {
  if (!isPiggybank(t.description)) return t.amount < 0;
  const operation = (t.operation ?? '').toLowerCase();
  if (/^resgate/.test(operation)) return false;
  if (/^aplicacao/.test(operation)) return true;
  return t.amount > 0;
}

/** What an investment pays out: a dividend, a share of profit, interest. It is income, unlike moving money in or out of the investment. */
const YIELD_TEXT = /^(rendimentos?|lucro)\b|\bcor (rendimento|dividendos?|jscp|jcp|btc)\b|\b(dividendos?|proventos?|jscp|jcp|juros sobre capital)\b|\bpagamento de cupom\b|\bcupom (de )?juros\b/;
/** What it costs to invest: exchange fees, income tax withheld, IOF, custody. Spending on investing, not a move of principal. */
const COST_TEXT = /\btx (emol|tta|ccp|liq|reg)\b|\bir (etf|renda fixa|fidc)\b|\birrf\b|\biof\b|come ?cotas|\bcustodia\b/;
/** Money that a bank moves by itself between the balance and an investment (Itaú APLIC AUT MAIS, a remunerated account). Not a decision of the owner. */
const SWEEP_TEXT = /\baplic aut\b|aplicacao automatica|resgate automatico|conta remunerada/;
/** Open Finance names the kind of operation. An application or a redemption is a move of principal. */
const PRINCIPAL_OPERATION = /^(aplicacao|resgate)_aplic_financeira$/;
const YIELD_OPERATION = /^rendimento_aplic_financeira$/;

/** One asset bought or sold: a bond or deposit by its name, the Treasury, the exchange settlement of a trade day. A transfer to a broker is not one. */
const TRADE_TEXT = /tesouro direto|^(emissao|venda|compra|resgate|vencimento|aplicacao) (cdb|rdb|lci|lca|lc|lf|cri|cra|debenture)\b|(compra|venda) de (renda (variavel|fixa)|cripto)|\bliq bolsa\b|\bcor (itaucor )?(liquidacao|operacoes b3)\b/;

/** True when the transaction is the purchase or the sale of an asset (not a fee or a tax of it). */
export function isAssetTrade(description: string): boolean {
  return !isInvestmentCost(description) && TRADE_TEXT.test(normalizeName(description));
}

/** True when the text is a cost of investing (a fee, a tax withheld). */
export function isInvestmentCost(description: string): boolean {
  return COST_TEXT.test(normalizeName(description));
}

/** True when the bank moved the money by itself between the balance and an investment. */
export function isSweep(description: string): boolean {
  return SWEEP_TEXT.test(normalizeName(description));
}

/** True when the transaction is something an investment paid, by the source's operation or by its text. */
export function isYield(description: string, operation: string | null = null): boolean {
  if (operation && YIELD_OPERATION.test(operation.toLowerCase())) return true;
  return YIELD_TEXT.test(normalizeName(description));
}

/** The categories a person can pick that mean a role (ours, or a source label that means the same). Choosing any other category says the transaction is something else. */
const CHOSEN_CATEGORY: Record<string, Role> = {
  'pagamento de fatura': 'card_payment',
  'transferencia entre minhas contas': 'own_transfer',
  investimentos: 'investment',
  'pagamento de emprestimo': 'loan_payment',
};

function firstMatch(rules: Array<[RegExp, Role]>, text: string): Role | null {
  for (const [pattern, role] of rules) if (pattern.test(text)) return role;
  return null;
}

/** The role the source's own words point to. */
export function evidenceRole(labels: string | null | Array<string | null>, description: string, operation: string | null = null): Role | null {
  // A yield is income even when the source labels it as an investment or as a move between the owner's own accounts.
  if (isYield(description, operation)) return null;
  if (isInvestmentCost(description)) return null;
  if (INVESTMENT_TEXT.test(normalizeName(description))) return 'investment';
  // Two sources can label one transaction differently (one said card fees, the other card payment), so every label counts.
  for (const label of Array.isArray(labels) ? labels : [labels]) {
    const found = label ? firstMatch(SOURCE_CATEGORY, normalizeName(label)) : null;
    if (found) return found;
  }
  const text = firstMatch(DESCRIPTION, normalizeName(description));
  if (text) return text;
  // The operation catches what the text does not (a stock purchase the bank called "Shopping" still says it moved principal).
  return operation && PRINCIPAL_OPERATION.test(operation.toLowerCase()) ? 'investment' : null;
}

/** The other party of a transfer, from texts like "Transferência enviada|Maria Souza". Null when the text has none. */
export function counterpartyOf(description: string): string | null {
  const at = description.lastIndexOf('|');
  if (at < 0) return null;
  const name = normalizeName(description.slice(at + 1));
  return name.split(' ').length >= 2 && name.length >= 8 ? name : null;
}

/** Names the owner appears under: the counterparty of every transfer a source itself marked as between the owner's own accounts. */
export function ownerNames(transactions: Array<{ sourceCategory: string | null; labels?: string[]; description: string }>): Set<string> {
  const names = new Set<string>();
  for (const t of transactions) {
    if (evidenceRole(t.labels ?? t.sourceCategory, t.description) !== 'own_transfer') continue;
    const name = counterpartyOf(t.description);
    if (name) names.add(name);
  }
  return names;
}

/** True when the counterparty is the owner. Banks truncate names, so one may be the start of the other. */
export function isOwner(description: string, owners: Set<string>): boolean {
  const name = counterpartyOf(description);
  if (!name) return false;
  for (const owner of owners) if (owner === name || owner.startsWith(name) || name.startsWith(owner)) return true;
  return false;
}

/**
 * The role to use. The user's own choice (a category set on the transaction or a rule) wins in both directions: picking
 * "Pagamento de fatura" makes it a card payment, picking anything else says it is not. An AI category never changes it.
 */
export function roleOf(input: { sourceCategory: string | null; labels?: string[]; description: string; operation?: string | null; category: string | null; categoryOrigin: 'source' | 'override' | 'rule' | 'ai'; owners?: Set<string>; ownerDocument?: boolean; card?: boolean }): Role | null {
  if (input.categoryOrigin === 'override' || input.categoryOrigin === 'rule') {
    // The user may pick our name for it or the sources' ("Credit card payment", "Same person transfer"): both mean the role.
    return (input.category ? (CHOSEN_CATEGORY[normalizeName(input.category)] ?? evidenceRole(input.category, '')) : null) ?? null;
  }
  // A yield is income: no source label or owner match turns it into a move of money.
  if (isYield(input.description, input.operation ?? null) || isInvestmentCost(input.description)) return null;
  const found = evidenceRole(input.labels ?? input.sourceCategory, input.description, input.operation ?? null);
  // A card charge buys something: money cannot go into an investment through the card, whatever the label says.
  if (found && !(found === 'investment' && input.card)) return found;
  // The other side's document is the owner's own.
  if (input.ownerDocument) return 'own_transfer';
  // A transfer to or from the owner's own name moves money between the owner's accounts.
  if (input.owners && input.owners.size > 0 && /transfer|pix|ted/i.test(`${(input.labels ?? [input.sourceCategory]).join(' ')} ${input.description}`) && isOwner(input.description, input.owners)) return 'own_transfer';
  return null;
}

const SLIP_TEXT = /boleto|bank slip|pix qr code|pagto antec|recebto pagto/;
const SLIP_WINDOW_BEFORE_DAYS = 45;
const SLIP_WINDOW_AFTER_DAYS = 30;


/**
 * Card bills paid with a boleto or a Pix QR code. The bank names the payee's collection system, not the card, so the text
 * alone says nothing. The amount does: an outflow that looks like a slip payment and equals a bill total to the cent,
 * close to that bill's due date, is that bill's payment. Each bill is used once.
 */
export function slipBillPayments(
  outflows: Array<{ id: string; day: string; amount: number; labels: string[]; description: string }>,
  bills: Array<{ dueDate: string; total: number }>,
): Set<string> {
  const free = bills.filter((b) => b.total > 0).map((b) => ({ due: dayNumber(b.dueDate), total: b.total }));
  const found = new Set<string>();
  const candidates = outflows
    .filter((t) => t.amount < 0 && SLIP_TEXT.test(normalizeName([...t.labels, t.description].join(' '))))
    .sort((a, b) => a.day.localeCompare(b.day));
  for (const t of candidates) {
    const day = dayNumber(t.day);
    const at = free.findIndex((b) => b.total === -t.amount && day >= b.due - SLIP_WINDOW_BEFORE_DAYS && day <= b.due + SLIP_WINDOW_AFTER_DAYS);
    if (at < 0) continue;
    free.splice(at, 1);
    found.add(t.id);
  }
  return found;
}
