import { normalizeName } from '../core/names.ts';
import type { PdfLine, PdfPage } from './reader.ts';

/**
 * Reads one payslip ("Demonstrativo de Pagamento") from the lines of a PDF. Only the figures, the month, the payment day, the rubrics,
 * the employer and the number of dependents come out: the person's name, registration and bank account are never read. A layout that does
 * not match, or rows that do not add up to the totals, is refused. Money in cents.
 */
// 'outro' is whatever else adds up, such as vacation or a share of profits paid apart.
export type PayslipKind = 'adiantamento' | 'mensal' | 'decimo' | 'outro';

export interface PayslipRow {
  code: string;
  name: string;
  side: 'earning' | 'discount';
  amount: number;
}

export interface ParsedPayslip {
  employer: { name: string; cnpj: string };
  /** Month the payslip refers to (YYYY-MM). */
  month: string;
  /** Day the money was paid, which decides the tax year. */
  paidOn: string;
  kind: PayslipKind;
  dependents: number;
  rows: PayslipRow[];
  earnings: number;
  discounts: number;
  net: number;
}

export type PayslipParse = { ok: true; value: ParsedPayslip } | { ok: false; reason: string };

const MONTHS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MONEY = /^-?\d{1,3}(?:\.\d{3})*,\d{2}-?$/;
const CNPJ = /\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/;
/** How far from the start of its column header an amount may be drawn. */
const COLUMN_REACH = 45;

const cents = (text: string): number => (text.includes('-') ? -1 : 1) * Number(text.replace(/\D/g, ''));
const refuse = (reason: string): PayslipParse => ({ ok: false, reason });
const UNKNOWN = 'Não é um demonstrativo de pagamento no formato que o app lê.';

export function parsePayslip(pages: readonly PdfPage[]): PayslipParse {
  const lines: PdfLine[] = pages.flatMap((p) => p.lines);
  if (!lines.some((l) => /demonstrativo de pagamento/i.test(l.text))) return refuse(UNKNOWN);
  const after = (label: RegExp): string => {
    const at = lines.findIndex((l) => label.test(l.text));
    return at < 0 ? '' : (lines[at + 1]?.text ?? '');
  };

  const employerLine = lines.find((l) => CNPJ.test(l.text));
  const cnpj = CNPJ.exec(employerLine?.text ?? '')?.[0];
  const employer = (employerLine?.text ?? '').replace(CNPJ, '').trim().slice(0, 120);
  if (!cnpj || !employer) return refuse('Não achei o nome e o CNPJ da empresa.');

  const reference = /\b\d{2}\/(\p{L}+)\/(\d{4})\b/u.exec(after(/REFER[EÊ]NCIA/));
  const monthNumber = reference ? MONTHS.indexOf(normalizeName(reference[1]!)) + 1 : 0;
  if (!reference || monthNumber === 0) return refuse('Não achei o mês de referência.');
  const month = `${reference[2]}-${String(monthNumber).padStart(2, '0')}`;

  const payment = /^\s*(\d{2})\/(\d{2})\/(\d{4})/.exec(after(/DATA DE PAGAMENTO/));
  const paidOn = payment ? `${payment[3]}-${payment[2]}-${payment[1]}` : '';
  const parsed = Date.parse(`${paidOn}T00:00:00Z`);
  if (!payment || Number.isNaN(parsed) || new Date(parsed).toISOString().slice(0, 10) !== paidOn) return refuse('Não achei a data de pagamento.');

  const depAt = lines.findIndex((l) => l.items.some((i) => i.text.trim() === 'DEP'));
  const depX = lines[depAt]?.items.find((i) => i.text.trim() === 'DEP')?.x ?? 0;
  const dep = lines[depAt + 1]?.items.filter((i) => Math.abs(i.x - depX) <= 20).sort((a, b) => Math.abs(a.x - depX) - Math.abs(b.x - depX))[0]?.text.trim();
  if (depAt < 0 || dep === undefined || !/^\d{1,2}$/.test(dep)) return refuse('Não achei o número de dependentes.');

  const isColumns = (l: PdfLine): boolean => /VENCIMENTOS/.test(l.text) && /DESCONTOS/.test(l.text) && !/L[IÍ]QUIDO/.test(l.text);
  const start = lines.findIndex(isColumns);
  const header = lines[start];
  const xOf = (label: string): number | undefined => header?.items.find((i) => i.text.includes(label))?.x;
  const earningX = xOf('VENCIMENTOS');
  const discountX = xOf('DESCONTOS');
  if (earningX === undefined || discountX === undefined) return refuse(UNKNOWN);
  const nameEnd = (xOf('QTDE') ?? earningX - 80) - 12;

  const rows: PayslipRow[] = [];
  for (const line of lines.slice(start + 1)) {
    // What comes after these lines are bases of calculation, not money paid.
    if (/BASE \/ OUTROS|TOTAIS/.test(line.text)) break;
    const code = /^(\d{4})(?!\d)/.exec(line.items[0]?.text ?? '')?.[1];
    if (!code || isColumns(line)) continue;
    const amounts = line.items.filter((i) => i.x >= earningX - COLUMN_REACH && MONEY.test(i.text.trim()));
    const found = amounts[0];
    if (amounts.length !== 1 || !found) return refuse(`A linha da rubrica ${code} não tem um valor que eu reconheça.`);
    const toEarning = Math.abs(found.x - earningX);
    const toDiscount = Math.abs(found.x - discountX);
    if (Math.min(toEarning, toDiscount) > COLUMN_REACH) return refuse(`O valor da rubrica ${code} está fora das colunas.`);
    const name = line.items.filter((i) => i.x < nameEnd).map((i) => i.text).join(' ').replace(/^\d{4}/, '').trim().slice(0, 80);
    rows.push({ code, name, side: toEarning <= toDiscount ? 'earning' : 'discount', amount: cents(found.text.trim()) });
  }

  const totals = lines.find((l) => /^TOTAIS\b/.test(l.text))?.items.filter((i) => MONEY.test(i.text.trim())).map((i) => cents(i.text.trim())) ?? [];
  const [earnings, discounts, net] = totals;
  if (totals.length !== 3 || earnings === undefined || discounts === undefined || net === undefined) return refuse('Não achei a linha de totais.');
  const sum = (side: PayslipRow['side']): number => rows.reduce((s, r) => (r.side === side ? s + r.amount : s), 0);
  if (rows.length === 0 || sum('earning') !== earnings || sum('discount') !== discounts || earnings - discounts !== net) return refuse('As linhas não somam o total do demonstrativo.');

  const has = (code: string): boolean => rows.some((r) => r.code === code);
  // A closing pays the base salary or takes the advance back; the missing-closing warnings look only at those.
  const kind: PayslipKind = has('0010') ? 'mensal' : has('0508') || has('0512') ? 'decimo' : rows.every((r) => r.code === '2820') ? 'adiantamento' : has('2821') ? 'mensal' : 'outro';

  return { ok: true, value: { employer: { name: employer, cnpj }, month, paidOn, kind, dependents: Number(dep), rows, earnings, discounts, net } };
}
