import { merchantName } from './merchant.ts';
import { normalizeName } from './names.ts';

export interface TitleInput {
  description: string;
  /** Cents with the sign of cash flow: negative is money out. */
  amount: number;
  role: 'card_payment' | 'own_transfer' | 'investment' | 'loan_payment' | null;
  /** PIX, TED, DOC or BOLETO when the source says. */
  operation: string | null;
  counterparty: { name: string | null } | null;
  /** The row is a move between the owner's account and an investment account, seen from that side. */
  investmentMove?: 'in' | 'out';
}

/** Charges banks write in their own words, shown the same way everywhere. */
const FIXED: Array<[RegExp, string]> = [
  [/custo trans.*exterior|^iof\b|imposto.*operacoes financeiras/, 'IOF'],
  [/anuidade/, 'Anuidade do cartão'],
  [/estorno.*multa/, 'Estorno de multa'],
  [/multa contratual|multa por atraso/, 'Multa por atraso'],
  [/juros e encargos|encargos financeiros|juros de mora/, 'Juros e encargos'],
  [/tarifa|tar\.? /, 'Tarifa bancária'],
  [/saldo adicionado/, 'Saldo adicionado na conta'],
  [/\btx (emol|tta|ccp|liq|reg)\b/, 'Taxas da B3'],
  [/\birrf\b/, 'IRRF'],
  [/^credito remuneracao\b/, 'Remuneração da conta'],
  [/^(lucro|rendimento|rendimentos)\b|\bcor (rendimento|dividendos?|jscp|jcp|btc)\b/, 'Rendimento'],
];

const OPERATIONS: Record<string, [out: string, in_: string]> = {
  pix: ['Pix enviado', 'Pix recebido'],
  ted: ['TED enviada', 'TED recebida'],
  doc: ['DOC enviado', 'DOC recebido'],
  boleto: ['Pagamento de boleto', 'Recebimento de boleto'],
};

/** The operation behind a bank description when the source did not say it. */
function operationOf(text: string): string | null {
  if (/\bpix\b/.test(text)) return 'pix';
  if (/\bted\b/.test(text)) return 'ted';
  if (/\bdoc\b/.test(text) && /enviad|recebid|transfer/.test(text)) return 'doc';
  if (/boleto/.test(text) && /pagamento|pagto|pgto/.test(text)) return 'boleto';
  return null;
}

const SWEEP_LINE = /\baplic aut\b|aplicacao automatica|resgate automatico|conta remunerada (aplicacao|resgate aplicacao)/;

/** A broker writes what happened and to which title: "VENDA - CDB BANCO X S.A. - Venc: 01/01/2030 CODE". */
const ASSET_LINE = /^\s*(emiss[aã]o|venda|compra|resgate|vencimento|aplica[cç][aã]o|irrf|iof)\s+-\s+((?:cdb|rdb|lci|lca|lc|lf|cri|cra|deb[eê]nture)\b.*?)(?:\s+-\s+venc\b.*)?$/i;
const ASSET_VERB: Record<string, string> = { emissao: 'Aplicação', compra: 'Aplicação', aplicacao: 'Aplicação', venda: 'Resgate', resgate: 'Resgate', vencimento: 'Resgate', irrf: 'IR', iof: 'IOF' };

/** The title of a line about one asset ("Resgate · CDB Banco X"), so its taxes read beside it. Null for any other text. */
export function assetTitle(description: string): string | null {
  const found = ASSET_LINE.exec(description);
  if (!found) return null;
  const asset = found[2]!.replace(/\s+s[./]?a\.?(?=\s|$)/i, '').trim().split(/\s+/);
  // Short words are the acronyms of the paper and the bank (CDB, LCA, BTG); the others are written as names.
  const name = asset.map((w) => (w.length <= 3 ? w.toUpperCase() : w[0]!.toUpperCase() + w.slice(1).toLowerCase())).join(' ');
  return `${ASSET_VERB[normalizeName(found[1]!)]} · ${name}`;
}

/**
 * One name for each kind of transaction, so a Pix, a card bill payment or an investment reads the same whatever the bank
 * wrote ("PAGTO. POR DEB EM C/C", "Pagamento recebido", "GASTOS CARTAO DE CREDITO - DOCTO: 3990288" are all "Pagamento
 * de fatura"). A shop or a person keeps its cleaned name. The original text is kept next to it and is what rules and
 * searches also match.
 */
export function titleOf(t: TitleInput): string {
  const out = t.amount < 0;
  // The bank parks the free balance by itself (a sale's net amount goes there the same night): neither a purchase nor a redemption of the owner's.
  if (t.role === 'investment' && SWEEP_LINE.test(normalizeName(t.description))) return out ? 'Aplicação automática do saldo' : 'Resgate automático do saldo';
  // What a piggy bank pays on its balance is a yield, not money put in.
  if (t.role === null && !out && /^rendimento_aplic_financeira$/.test((t.operation ?? '').toLowerCase()) && /piggybank|cofrinho/.test(normalizeName(t.description))) return 'Rendimento do cofrinho';
  // A yield, a tax or a move of one asset says which asset; a role the owner or the app gave (own transfer, loan) comes first.
  const asset = t.role === null || t.role === 'investment' ? assetTitle(t.description) : null;
  if (asset) return asset;
  if (t.role === 'card_payment') return 'Pagamento de fatura';
  if (t.role === 'loan_payment') return t.amount > 0 ? 'Empréstimo recebido' : 'Pagamento de empréstimo';
  if (t.role === 'own_transfer') return out ? 'Transferência para suas contas' : 'Transferência de suas contas';
  if (t.role === 'investment') {
    // Money arriving in the investment account from the owner's other account is an aporte; money leaving it for one is a resgate.
    if (t.investmentMove) return t.investmentMove === 'in' ? 'Aporte' : 'Resgate';
    // A piggy bank (99Pay's cofrinho) lists what goes in and what comes out as credits: the operation says which. Without one, a credit is money going in.
    if (/piggybank|cofrinho/.test(normalizeName(t.description))) {
      const operation = (t.operation ?? '').toLowerCase();
      const redeemed = /^resgate/.test(operation) || (!/^aplicacao/.test(operation) && out);
      return redeemed ? 'Resgate do cofrinho' : 'Aporte no cofrinho';
    }
    if (/rendimento|lucro|dividendo|juros/.test(normalizeName(t.description))) return 'Rendimento';
    return out ? 'Aplicação' : 'Resgate';
  }
  const text = normalizeName(t.description);
  for (const [pattern, title] of FIXED) if (pattern.test(text)) return title;
  const operation = (t.operation ? t.operation.toLowerCase() : null) ?? operationOf(text);
  const known = operation ? OPERATIONS[operation] : undefined;
  if (known) {
    // "Pagamento de boleto Receita Federal": what comes after the phrase is who was paid.
    const spoken = t.description.replace(/^(pagamento|pagto|pgto)( de| do| da)? (boleto|titulo)\s*/i, '');
    const who = t.counterparty?.name ? merchantName(t.counterparty.name) : spoken.trim() === '' ? '' : merchantName(spoken);
    const generic = /^(pix|ted|doc|boleto|pagamento|transferencia|enviad|recebid|key|chave)( |$)/.test(normalizeName(who));
    const label = out ? known[0] : known[1];
    return who && !generic && who.length > 1 ? `${label} · ${who}` : label;
  }
  const name = merchantName(t.description);
  return name.length > 0 ? name : t.description;
}

/**
 * What the screens show for a transaction the owner named. An installment gets its counter at the end ("Notebook novo 2/5"),
 * from the number and count the app knows; when the count is not known, only the number ("Notebook novo (parcela 2)").
 */
export function namedTitle(name: string, installment: { number: number; total: number | null } | null): string {
  if (!installment || !Number.isInteger(installment.number) || installment.number < 1) return name;
  const { number, total } = installment;
  return total !== null && Number.isInteger(total) && total >= 2 && total >= number ? `${name} ${number}/${total}` : `${name} (parcela ${number})`;
}
