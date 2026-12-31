/**
 * The income tax rules of a person living in Brazil, by calendar year, so a change of law is a change here. Money in cents, rates as
 * fractions. `docs/impostos.md` says where each figure comes from and which are still to be confirmed.
 */
const SITE = 'https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda';
const LAW = 'https://www.planalto.gov.br/ccivil_03';

export const TAX_SOURCES = {
  tables: `${SITE}/tabelas/2026`,
  who: `${SITE}/quem`,
  carneLeao: `${SITE}/pagamento/carne-leao`,
  faq: 'https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/perguntas-e-respostas/dirpf/p-r-irpf-2026-v1-00-2026-04-23.pdf',
  law15270: `${LAW}/_ato2023-2026/2025/lei/l15270.htm`,
  law14754: `${LAW}/_ato2023-2026/2023/lei/l14754.htm`,
  law11033: `${LAW}/_ato2004-2006/2004/lei/l11033.htm`,
  lc224: `${LAW}/leis/lcp/lcp224.htm`,
  law9430: `${LAW}/leis/l9430.htm`,
  law15588: `${LAW}/_ato2023-2026/2026/lei/l15588.htm`,
} as const;

export interface Bracket {
  /** Upper limit of the base, inclusive; null for the last one. */
  upTo: number | null;
  rate: number;
  deduct: number;
}

/** The reduction of Lei 15.270: all the tax up to `full`, then `base - factor * income` up to `partial`. */
export interface Reduction {
  full: number;
  fullMax: number;
  partial: number;
  base: number;
  factor: number;
}

export interface TaxYear {
  year: number;
  monthly: Bracket[];
  annual: Bracket[];
  monthlyReduction: Reduction;
  annualReduction: Reduction;
  simplified: { share: number; max: number };
  dependent: number;
  educationPerPerson: number;
  /** Private pension (PGBL) as a share of the taxable income. */
  pensionShare: number;
  jcpRate: number;
  /** Variable income: sales of shares in a month up to this are exempt (not day trades, ETFs, FIIs or BDRs). */
  stockExemptSales: number;
  swingRate: number;
  dayTradeRate: number;
  fundQuotaRate: number;
  cryptoExemptSales: number;
  /** Gains on goods and crypto: rate by the slice of the gain. */
  capitalGains: Array<{ upTo: number | null; rate: number }>;
  /** A DARF below this is added to the next one. */
  darfMinimum: number;
  darf: { variableIncome: string; carneLeao: string; capitalGains: string };
  /** Taken off the income of a month before the monthly table (carnê-leão). */
  monthlySimplified: number;
  /** Income tax on fixed income by how long the money stayed, in days. */
  fixedIncome: Array<{ upTo: number | null; rate: number }>;
  /** Lei 15.270, shown as a warning only: dividends of one company in a month, and income of a year, above which there is more tax. */
  dividendMonthlyLimit: number;
  minimumTaxIncome: number;
  /** Below these an account, a debt or a crypto holding is left out of the declaration. */
  minAccountBalance: number;
  minDebt: number;
  minCryptoAsset: number;
  /** Late payment, Lei 9.430 art. 61. */
  late: { finePerDay: number; fineMax: number; paymentMonthInterest: number };
  /** The year whose figures these are, when the year has none of its own published. */
  inheritedFrom: number | null;
  /**
   * Who must file. The limits of this calendar year are not published yet: these are the ones of the year before, kept as a reference.
   */
  mustFile: { taxableIncome: number; exemptIncome: number; assets: number; exchangeOperations: number; referenceOf: number };
  /** Declaration and tables that could not be confirmed on an official page are listed for the owner. */
  unconfirmed: string[];
}

export const TAX_YEARS: Record<number, TaxYear> = {
  2026: {
    year: 2026,
    monthly: [
      { upTo: 242880, rate: 0, deduct: 0 },
      { upTo: 282665, rate: 0.075, deduct: 18216 },
      { upTo: 375105, rate: 0.15, deduct: 39416 },
      { upTo: 466468, rate: 0.225, deduct: 67549 },
      { upTo: null, rate: 0.275, deduct: 90873 },
    ],
    annual: [
      { upTo: 2914560, rate: 0, deduct: 0 },
      { upTo: 3391980, rate: 0.075, deduct: 218592 },
      { upTo: 4501260, rate: 0.15, deduct: 472991 },
      { upTo: 5597616, rate: 0.225, deduct: 810585 },
      { upTo: null, rate: 0.275, deduct: 1090466 },
    ],
    monthlyReduction: { full: 500000, fullMax: 31289, partial: 735000, base: 97862, factor: 0.133145 },
    annualReduction: { full: 6000000, fullMax: 269415, partial: 8820000, base: 842973, factor: 0.095575 },
    simplified: { share: 0.2, max: 1764000 },
    dependent: 227508,
    educationPerPerson: 356150,
    pensionShare: 0.12,
    jcpRate: 0.175,
    stockExemptSales: 2000000,
    swingRate: 0.15,
    dayTradeRate: 0.2,
    fundQuotaRate: 0.2,
    cryptoExemptSales: 3500000,
    capitalGains: [
      { upTo: 500000000, rate: 0.15 },
      { upTo: 1000000000, rate: 0.175 },
      { upTo: 3000000000, rate: 0.2 },
      { upTo: null, rate: 0.225 },
    ],
    darfMinimum: 1000,
    darf: { variableIncome: '6015', carneLeao: '0190', capitalGains: '4600' },
    monthlySimplified: 60720,
    fixedIncome: [
      { upTo: 180, rate: 0.225 },
      { upTo: 360, rate: 0.2 },
      { upTo: 720, rate: 0.175 },
      { upTo: null, rate: 0.15 },
    ],
    dividendMonthlyLimit: 5000000,
    minimumTaxIncome: 60000000,
    minAccountBalance: 14000,
    minDebt: 500000,
    minCryptoAsset: 500000,
    late: { finePerDay: 0.0033, fineMax: 0.2, paymentMonthInterest: 0.01 },
    inheritedFrom: null,
    mustFile: { taxableIncome: 3558400, exemptIncome: 20000000, assets: 80000000, exchangeOperations: 4000000, referenceOf: 2025 },
    unconfirmed: [
      'Limites de obrigatoriedade e prazo da declaração de 2027 (não publicados)',
      'Tratamento de BDR e código do DARF para FII',
      'Venda em day trade entrar no limite de isenção de ações (o app soma, por cautela)',
    ],
  },
};
// The tables of 2027 are not out: the year starts as a copy of 2026 and each figure can be changed.
TAX_YEARS[2027] = { ...TAX_YEARS[2026]!, year: 2027, inheritedFrom: 2026 };

/**
 * Securities that pay no income tax by their issue date. Lei 15.588 of 2026 takes 5% at source from the ones issued from 2027 on; the ones
 * issued up to 2026 stay exempt until they are due.
 */
export interface SecurityRule {
  /** Rate for a title issued before `from`, and for one issued from then on. */
  before: number;
  from: string;
  after: number;
}

export type SecurityKind = 'LCI' | 'LCA' | 'CRI' | 'CRA' | 'LIG' | 'INCENTIVIZED_DEBENTURE';

const TAXED_FROM_2027: SecurityRule = { before: 0, from: '2027-01-01', after: 0.05 };

export const SECURITIES: Record<SecurityKind, SecurityRule> = {
  LCI: TAXED_FROM_2027,
  LCA: TAXED_FROM_2027,
  CRI: TAXED_FROM_2027,
  CRA: TAXED_FROM_2027,
  LIG: TAXED_FROM_2027,
  INCENTIVIZED_DEBENTURE: { before: 0, from: '2027-01-01', after: 0 },
};

/** The rules of a year; the latest known when the year has none yet. */
export const taxYear = (year: number): TaxYear => TAX_YEARS[year] ?? TAX_YEARS[Math.max(...Object.keys(TAX_YEARS).map(Number))]!;

/** The tax of a base by a progressive table. */
export function progressive(base: number, table: readonly Bracket[]): number {
  if (base <= 0) return 0;
  const bracket = table.find((b) => b.upTo === null || base <= b.upTo)!;
  return Math.max(0, Math.round(base * bracket.rate - bracket.deduct));
}

/** How much Lei 15.270 takes off a tax, given the taxable income (not the base). */
export function reductionOf(tax: number, income: number, r: Reduction): number {
  if (income <= r.full) return Math.min(tax, r.fullMax);
  if (income > r.partial) return 0;
  return Math.min(tax, Math.max(0, Math.round(r.base - r.factor * income)));
}
