// No imports: the web app bundles this list for its form.
/** The kinds a hand entry can be, in the sources' own words (so the kind, the class and the indexer come out as for a real position). */
export const MANUAL_KINDS: Record<string, { type: string; label: string; coded: boolean }> = {
  STOCK: { type: 'EQUITY', label: 'Ações', coded: true },
  REAL_ESTATE_FUND: { type: 'EQUITY', label: 'Fundos imobiliários', coded: true },
  ETF: { type: 'ETF', label: 'ETFs', coded: true },
  BDR: { type: 'EQUITY', label: 'BDRs', coded: true },
  TREASURY: { type: 'FIXED_INCOME', label: 'Tesouro Direto', coded: false },
  CDB: { type: 'FIXED_INCOME', label: 'CDB', coded: false },
  LCI: { type: 'FIXED_INCOME', label: 'LCI', coded: false },
  LCA: { type: 'FIXED_INCOME', label: 'LCA', coded: false },
  CRI: { type: 'FIXED_INCOME', label: 'CRI', coded: false },
  CRA: { type: 'FIXED_INCOME', label: 'CRA', coded: false },
  DEBENTURE: { type: 'FIXED_INCOME', label: 'Debêntures', coded: false },
  INVESTMENT_FUND: { type: 'MUTUAL_FUND', label: 'Fundos', coded: false },
  PENSION: { type: 'MUTUAL_FUND', label: 'Previdência', coded: false },
};
