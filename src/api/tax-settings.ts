import { SECURITIES, TAX_YEARS, taxYear, type SecurityKind, type SecurityRule, type TaxYear } from '../core/tax-rules.ts';
import type { Store } from '../store/store.ts';

/**
 * The owner's changes to the tax rules, over the defaults of `src/core/tax-rules.ts`, so a change of law does not wait for a new version.
 * A scope is a calendar year or `securities`; a path names one figure ("monthly.1.rate"). Clearing a change brings the default back.
 */
export const TAX_RULES_KEY = 'tax_rules';
const SECURITIES_SCOPE = 'securities';
const MAX_MONEY = 100_000_000_000;

export type RuleType = 'money' | 'percent' | 'number' | 'date';

export interface RuleField {
  path: string;
  group: string;
  label: string;
  type: RuleType;
  value: number | string;
  standard: number | string;
}

type Overrides = Record<string, Record<string, number | string>>;

function readOverrides(store: Store): Overrides {
  try {
    const value = JSON.parse(store.getSetting(TAX_RULES_KEY) || '{}') as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Overrides) : {};
  } catch {
    return {};
  }
}

const GROUPS: Record<string, string> = {
  monthly: 'Tabela mensal', annual: 'Tabela anual', monthlyReduction: 'Redução mensal', annualReduction: 'Redução anual', simplified: 'Desconto simplificado',
  capitalGains: 'Ganho de capital', fixedIncome: 'Renda fixa', mustFile: 'Quem declara', late: 'Atraso',
};
const LABELS: Record<string, string> = {
  upTo: 'até', rate: 'alíquota', deduct: 'deduzir', full: 'renda com redução total', fullMax: 'redução total máxima', partial: 'renda com redução parcial',
  base: 'parcela fixa', factor: 'fator sobre a renda', share: 'parte da renda', max: 'teto', dependent: 'Dependente', educationPerPerson: 'Educação por pessoa',
  pensionShare: 'PGBL, parte da renda', jcpRate: 'IR do JCP', stockExemptSales: 'Ações: vendas isentas no mês', swingRate: 'Operação comum', dayTradeRate: 'Day trade',
  fundQuotaRate: 'Cotas de FII', cryptoExemptSales: 'Cripto: vendas isentas no mês', darfMinimum: 'DARF mínimo', monthlySimplified: 'Desconto simplificado mensal',
  dividendMonthlyLimit: 'Dividendos por empresa no mês sem retenção', minimumTaxIncome: 'Renda anual sem imposto mínimo', minAccountBalance: 'Conta: declarar acima de',
  minDebt: 'Dívida: declarar acima de', minCryptoAsset: 'Cripto: declarar a partir de', taxableIncome: 'rendimentos tributáveis', exemptIncome: 'isentos e exclusivos',
  assets: 'bens e direitos', exchangeOperations: 'operações em bolsa', finePerDay: 'multa por dia', fineMax: 'multa máxima', paymentMonthInterest: 'juros do mês do pagamento',
  before: 'IR se emitido antes da data', from: 'mudança para emissões a partir de', after: 'IR se emitido a partir da data',
};
const SECURITY_LABEL: Record<SecurityKind, string> = { LCI: 'LCI', LCA: 'LCA', CRI: 'CRI', CRA: 'CRA', LIG: 'LIG', INCENTIVIZED_DEBENTURE: 'Debênture incentivada' };
/** Numbers of a year that are not a rule to change. */
const FIXED = new Set(['year', 'inheritedFrom', 'referenceOf']);

const typeOf = (key: string, value: unknown): RuleType => (typeof value === 'string' ? 'date' : key === 'factor' ? 'number' : /rate$|share$|^before$|^after$|^finePerDay$|^fineMax$|interest/i.test(key) ? 'percent' : key === 'upTo' && (value as number) <= 10_000 ? 'number' : 'money');

/** Every figure of an object, with the path that reaches it. Codes, texts and open-ended limits are left out. */
function figures(node: unknown, path: string[] = []): Array<[string[], number | string]> {
  if (typeof node === 'number') return FIXED.has(path.at(-1)!) ? [] : [[path, node]];
  if (typeof node === 'string') return path.at(-1) === 'from' ? [[path, node]] : [];
  if (node === null || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([key, child]) => (key === 'darf' || key === 'unconfirmed' ? [] : figures(child, [...path, key])));
}

const standardOf = (scope: string): object | null => (scope === SECURITIES_SCOPE ? SECURITIES : (TAX_YEARS[Number(scope)] ?? null));

function withOverrides<T>(standard: T, changes: Record<string, number | string> | undefined): T {
  const out = structuredClone(standard);
  for (const [path, value] of Object.entries(changes ?? {})) {
    const keys = path.split('.');
    let node = out as Record<string, unknown>;
    for (const key of keys.slice(0, -1)) node = (Object.hasOwn(node, key) ? node[key] : {}) as Record<string, unknown>;
    const last = keys.at(-1)!;
    if (Object.hasOwn(node, last) && typeof node[last] === typeof value) node[last] = value;
  }
  return out;
}

/** The rules of a year as the owner has them. */
export function effectiveRules(store: Store, year: number): TaxYear {
  const standard = taxYear(year);
  return withOverrides(standard, readOverrides(store)[String(standard.year)]);
}

export function effectiveSecurities(store: Store): Record<SecurityKind, SecurityRule> {
  // structuredClone keeps one shared object shared, so each kind gets its own before a change.
  const own = Object.fromEntries(Object.entries(SECURITIES).map(([k, v]) => [k, { ...v }])) as Record<SecurityKind, SecurityRule>;
  return withOverrides(own, readOverrides(store)[SECURITIES_SCOPE]);
}

/** The figures of a scope, each with its current value and the default. */
export function ruleFields(store: Store, scope: string): RuleField[] {
  const standard = standardOf(scope);
  if (!standard) return [];
  const source = scope === SECURITIES_SCOPE ? Object.fromEntries(Object.entries(SECURITIES).map(([k, v]) => [k, { ...v }])) : standard;
  const changes = readOverrides(store)[scope] ?? {};
  return figures(source).map(([keys, value]) => {
    const path = keys.join('.');
    const key = keys.at(-1)!;
    const [head] = keys as [string];
    const row = keys.length > 2 ? `, faixa ${Number(keys[1]) + 1}` : '';
    const group = scope === SECURITIES_SCOPE ? SECURITY_LABEL[head as SecurityKind] : keys.length > 1 ? GROUPS[head]! : 'Geral';
    const label = `${LABELS[key] ?? key}${row}`;
    return { path, group, label: label[0]!.toUpperCase() + label.slice(1), type: typeOf(key, value), value: changes[path] ?? value, standard: value };
  });
}

export type RuleResult = { ok: true; value: null } | { ok: false; status: number; error: string };

/** Changes one figure, or with `value` null brings it back to the default; without a path, the whole scope goes back. */
export function saveRule(store: Store, scope: string, path: string | null, value: unknown, now: Date): RuleResult {
  const bad = (error: string): RuleResult => ({ ok: false, status: 400, error });
  if (!standardOf(scope)) return bad('Ano ou grupo de regras desconhecido.');
  const all = readOverrides(store);
  const changes = { ...all[scope] };
  if (path === null) {
    for (const key of Object.keys(changes)) delete changes[key];
  } else {
    const field = ruleFields(store, scope).find((f) => f.path === path);
    if (!field) return bad('Regra desconhecida.');
    if (value === null || value === field.standard) delete changes[path];
    else if (field.type === 'date') {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return bad('Informe uma data válida.');
      changes[path] = value;
    } else {
      const max = field.type === 'percent' || field.type === 'number' ? (path.endsWith('upTo') ? 100_000 : 1) : MAX_MONEY;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max || (field.type === 'money' && !Number.isInteger(value))) return bad('Valor fora do intervalo aceito.');
      changes[path] = value;
    }
  }
  const next = { ...all, [scope]: changes };
  if (Object.keys(changes).length === 0) delete next[scope];
  store.setSetting(TAX_RULES_KEY, JSON.stringify(next), now.toISOString());
  return { ok: true, value: null };
}
