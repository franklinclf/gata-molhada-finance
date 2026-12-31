import { randomBytes } from 'node:crypto';
import { previousBusinessDay } from '../core/business-days.ts';
import { lastDayOf, nextMonth } from '../core/dates.ts';
import type { TaxYear } from '../core/tax-rules.ts';
import { localDay } from '../core/time.ts';
import type { Store } from '../store/store.ts';
import { settlements } from './b3-settlement.ts';
import { ignoreBrokerTrade, readBrokerTrades } from './broker-trades.ts';
import { readManual } from './manual-investments.ts';

/**
 * The monthly tax on variable income and crypto, from the purchases and sales the owner typed or imported. The average price needs every
 * trade since the position was opened, or the position and the loss before the first trade listed (the opening). Money in cents.
 */
export const TRADES_KEY = 'tax_trades';
export const OPENING_KEY = 'tax_opening';
const MAX_TRADES = 20_000;
const MAX_POSITIONS = 500;
const MAX_ERRORS = 20;
const MAX_MONEY = 100_000_000_000;
/** Quantities are fractions for crypto: below this they are the same. */
const EPS = 1e-9;

export type TradeAsset = 'stock' | 'fii' | 'etf' | 'bdr' | 'crypto';
const ASSETS: readonly TradeAsset[] = ['stock', 'fii', 'etf', 'bdr', 'crypto'];

export interface Trade {
  id: string;
  day: string;
  code: string;
  asset: TradeAsset;
  side: 'buy' | 'sell';
  quantity: number;
  /** Total of the order. */
  amount: number;
  from: 'typed' | 'imported' | 'manual' | 'broker';
}

/** Losses and positions before the first trade listed. */
export interface Opening {
  losses: { swing: number; daytrade: number; fii: number };
  positions: Array<{ code: string; quantity: number; cost: number }>;
}

export interface TradeMonth {
  month: string;
  /** Last day to pay the month's DARF. */
  due: string;
  /** Swing sales of shares (what the exemption looks at) and sales of crypto. */
  stockSales: number;
  cryptoSales: number;
  /** Net result of the month per bucket, before earlier losses. `swing` leaves out the exempt gain on shares. */
  result: { swing: number; daytrade: number; fii: number; crypto: number };
  exempt: { stock: number; crypto: number };
  tax: { swing: number; daytrade: number; fii: number; crypto: number };
  /** What to pay, by DARF code; includes earlier amounts that were below the minimum. */
  darfs: Array<{ code: string; amount: number }>;
  /** Tax still below the DARF minimum after this month, to be added to a later one. */
  carried: number;
}

export type TaxTradeResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string };
const bad = (error: string): { ok: false; status: number; error: string } => ({ ok: false, status: 400, error });

function readJson(store: Store, key: string): unknown {
  try {
    return JSON.parse(store.getSetting(key) || 'null') as unknown;
  } catch {
    return null;
  }
}

function readStored(store: Store): Trade[] {
  const parsed = readJson(store, TRADES_KEY);
  return Array.isArray(parsed) ? (parsed as Trade[]) : [];
}

const writeStored = (store: Store, list: Trade[], now: Date): void => store.setSetting(TRADES_KEY, JSON.stringify(list), now.toISOString());

/** Upper case without spaces; the fractional market code (PETR4F) is the normal one. */
const cleanCode = (value: unknown): string => (typeof value === 'string' ? value.toUpperCase().replace(/\s+/g, '').replace(/^([A-Z][A-Z0-9]{3}\d{1,2})F$/, '$1') : '');
const validCode = (code: string): boolean => /^[A-Z][A-Z0-9]{3}(?:[3-8]|11|3[1-9])$/.test(code) || /^[A-Z]{2,10}$/.test(code);

/** The class by the shape of the code. A code ending in 11 can be a fund, an ETF or a unit: it is taken as a fund. */
function guessAsset(code: string): TradeAsset {
  if (/^[A-Z]+$/.test(code)) return 'crypto';
  if (/3[1-9]$/.test(code)) return 'bdr';
  return code.endsWith('11') ? 'fii' : 'stock';
}

const KIND_ASSET: Record<string, TradeAsset> = { STOCK: 'stock', REAL_ESTATE_FUND: 'fii', ETF: 'etf', BDR: 'bdr' };

const isRealDay = (day: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(Date.parse(day)).toISOString().slice(0, 10) === day;

/** The stored trades plus the purchases and sales typed as investments, without the ones the stored list already has. */
export function readTrades(store: Store): Trade[] {
  const stored = readStored(store);
  const free = new Set(stored);
  const typed: Trade[] = [];
  for (const e of readManual(store)) {
    const asset = KIND_ASSET[e.kind];
    if (!asset || e.code === null || e.quantity === null) continue;
    const trade: Trade = { id: e.id, day: e.day, code: cleanCode(e.code), asset, side: e.side ?? 'buy', quantity: e.quantity, amount: e.amount, from: 'manual' };
    const same = [...free].filter((t) => t.day === trade.day && t.code === trade.code && t.side === trade.side);
    // One order of the same quantity, or the fills of one order adding up to it.
    const one = same.find((t) => Math.abs(t.quantity - trade.quantity) < EPS);
    const covered = one ? [one] : Math.abs(same.reduce((s, t) => s + t.quantity, 0) - trade.quantity) < EPS ? same : [];
    if (covered.length === 0) typed.push(trade);
    else for (const t of covered) free.delete(t);
  }
  const listed = [...stored, ...typed];
  return [...listed, ...brokerTrades(store, listed)].sort((a, b) => a.day.localeCompare(b.day));
}

/** How far apart a purchase typed in Investimentos and the same one from a statement may be dated. */
const SAME_ORDER_DAYS = 5;
const daysApart = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/** The broker's trades that nothing typed or imported already lists, with the B3 fees of the trading day in their amount. */
function brokerTrades(store: Store, listed: readonly Trade[]): Trade[] {
  const etfs = new Set(store.listSourceInvestments().flatMap((p) => (p.subtype === 'ETF' && p.code ? [cleanCode(p.code)] : [])));
  const all = readBrokerTrades(store).map((t): Trade => ({ id: t.id, day: t.day, code: t.code, asset: etfs.has(t.code) ? 'etf' : KIND_ASSET[t.subtype ?? ''] ?? guessAsset(t.code), side: t.side, quantity: t.quantity, amount: t.amount, from: 'broker' }));
  const days = settlements(store);
  const turnover = new Map<string, number>();
  for (const t of all) turnover.set(t.day, (turnover.get(t.day) ?? 0) + t.amount);
  const used = new Set<Trade>();
  const near = (a: Trade, b: Trade): boolean => a.code === b.code && a.side === b.side && daysApart(a.day, b.day) <= SAME_ORDER_DAYS;
  const free = new Set(all);
  // First one order against one order, then the fills of a day against one order that adds them up.
  for (const t of [...free]) {
    const twin = listed.filter((o) => !used.has(o) && near(t, o) && Math.abs(o.quantity - t.quantity) < EPS).sort((a, b) => daysApart(a.day, t.day) - daysApart(b.day, t.day))[0];
    if (twin) {
      used.add(twin);
      free.delete(t);
    }
  }
  for (const o of listed) {
    if (used.has(o)) continue;
    for (const first of [...free].filter((t) => near(t, o))) {
      const fills = [...free].filter((t) => t.code === first.code && t.side === first.side && t.day === first.day);
      if (Math.abs(fills.reduce((s, t) => s + t.quantity, 0) - o.quantity) >= EPS) continue;
      for (const t of fills) free.delete(t);
      break;
    }
  }
  return [...free].map((t) => {
    const day = days.get(t.day);
    if (!day) return t;
    const share = Math.round((day.fees * t.amount) / Math.max(turnover.get(t.day)!, Math.abs(day.net)));
    return { ...t, amount: t.side === 'buy' ? t.amount + share : t.amount - share };
  });
}

/** A day whose settlement is larger than the trades listed for it has a trade missing. */
function missingTrades(store: Store, trades: readonly Trade[]): string[] {
  // Fees were added to the broker's trades: the settlement is compared with the price alone.
  const raw = new Map(readBrokerTrades(store).map((t) => [t.id, t.amount]));
  const out: string[] = [];
  for (const [day, { net }] of [...settlements(store)].sort(([a], [b]) => a.localeCompare(b))) {
    const listed = trades.filter((t) => t.day === day && t.asset !== 'crypto').reduce((s, t) => s + (t.side === 'buy' ? 1 : -1) * (raw.get(t.id) ?? t.amount), 0);
    // Another broker on the same day can only make the list larger.
    if (Math.abs(net) - Math.abs(listed) > 100) out.push(`Pregão de ${day.split('-').reverse().join('/')}: a liquidação da B3 soma ${brl(Math.abs(net))} e as negociações listadas somam ${brl(Math.abs(listed))}. Falta lançar alguma.`);
  }
  return out;
}

/** What may make the tax wrong without showing: a sale typed without a quantity, and what looks like the same order listed twice. */
export function tradeDoubts(store: Store): string[] {
  const brDay = (day: string): string => day.split('-').reverse().join('/');
  const out: string[] = [];
  for (const e of readManual(store)) {
    if (KIND_ASSET[e.kind] && e.side === 'sell' && e.quantity === null) out.push(`A venda de ${e.code ?? e.name} em ${brDay(e.day)} não tem quantidade e ficou fora do imposto.`);
  }
  const trades = readTrades(store);
  const listed = trades.filter((t) => t.from === 'typed' || t.from === 'imported');
  for (const t of trades.filter((x) => x.from === 'manual')) {
    const twin = listed.find((o) => o.code === t.code && o.side === t.side && Math.abs(o.quantity - t.quantity) < EPS && Math.abs(Date.parse(o.day) - Date.parse(t.day)) <= SAME_ORDER_DAYS * 86_400_000);
    if (twin) out.push(`${t.code}: a mesma ${t.side === 'buy' ? 'compra' : 'venda'} parece lançada duas vezes (${brDay(t.day)} e ${brDay(twin.day)}). Apague uma.`);
  }
  return [...out, ...missingTrades(store, trades)];
}

const brl = (cents: number): string => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const newId = (now: Date): string => `t${now.getTime().toString(36)}${randomBytes(4).toString('hex')}`;

export function addTrade(store: Store, input: Record<string, unknown>, now: Date): TaxTradeResult<Trade> {
  const code = cleanCode(input.code);
  if (!validCode(code)) return bad('Informe o código do ativo (ex.: ABCD3 ou BTC).');
  const asset = input.asset as TradeAsset;
  if (!ASSETS.includes(asset)) return bad('Informe a classe do ativo.');
  const side = input.side;
  if (side !== 'buy' && side !== 'sell') return bad('Informe se é compra ou venda.');
  const { quantity, amount, day } = input;
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1e9) return bad('A quantidade precisa ser maior que zero.');
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0 || amount > MAX_MONEY) return bad('O valor precisa ser maior que zero, em centavos inteiros.');
  if (typeof day !== 'string' || !isRealDay(day) || day > localDay(now.toISOString())) return bad('Informe uma data válida, que não esteja no futuro.');
  const list = readStored(store);
  if (list.length >= MAX_TRADES) return bad(`No máximo ${MAX_TRADES} negociações.`);
  const trade: Trade = { id: newId(now), day, code, asset, side, quantity, amount, from: 'typed' };
  writeStored(store, [...list, trade], now);
  return { ok: true, value: trade };
}

export function removeTrade(store: Store, id: string, now: Date): TaxTradeResult<null> {
  const list = readStored(store);
  if (ignoreBrokerTrade(store, id, now)) return { ok: true, value: null };
  if (!list.some((t) => t.id === id)) return { ok: false, status: 404, error: 'not_found' };
  writeStored(store, list.filter((t) => t.id !== id), now);
  return { ok: true, value: null };
}

export function readOpening(store: Store): Opening {
  const parsed = readJson(store, OPENING_KEY) as Partial<Opening> | null;
  return { losses: { swing: 0, daytrade: 0, fii: 0, ...parsed?.losses }, positions: parsed?.positions ?? [] };
}

export function saveOpening(store: Store, input: Record<string, unknown>, now: Date): TaxTradeResult<Opening> {
  const losses = (input.losses ?? {}) as Record<string, unknown>;
  const cents = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_MONEY;
  const { swing = 0, daytrade = 0, fii = 0 } = losses;
  if (!cents(swing) || !cents(daytrade) || !cents(fii)) return bad('Os prejuízos precisam ser centavos inteiros, sem sinal negativo.');
  const rows = input.positions ?? [];
  if (!Array.isArray(rows) || rows.length > MAX_POSITIONS) return bad(`Informe no máximo ${MAX_POSITIONS} posições.`);
  const positions: Opening['positions'] = [];
  for (const row of rows as Array<Record<string, unknown> | null>) {
    const code = cleanCode(row?.code);
    const quantity = row?.quantity;
    const cost = row?.cost;
    if (!validCode(code) || typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0 || !cents(cost)) return bad('Cada posição precisa de código, quantidade maior que zero e custo em centavos.');
    if (positions.some((p) => p.code === code)) return bad(`A posição de ${code} aparece mais de uma vez.`);
    positions.push({ code, quantity, cost });
  }
  const opening: Opening = { losses: { swing, daytrade, fii }, positions };
  store.setSetting(OPENING_KEY, JSON.stringify(opening), now.toISOString());
  return { ok: true, value: opening };
}

/** Column names of the simple header and of the B3 "Negociação" export, without accents. */
const COLUMNS = {
  day: ['data', 'data do negocio'],
  code: ['codigo', 'codigo de negociacao'],
  side: ['tipo', 'tipo de movimentacao'],
  quantity: ['quantidade'],
  amount: ['valor'],
};

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

/** A Brazilian number ("1.234,56", "R$ 10,00"); NaN for anything else, so "0.5" is refused instead of read as 5. */
function brNumber(text: string): number {
  const t = text.replace(/R\$|\s/g, '');
  return /^([1-9]\d{0,2}(\.\d{3})+|\d+)(,\d+)?$/.test(t) ? Number(t.replace(/\./g, '').replace(',', '.')) : NaN;
}

const tradeKey = (t: Trade): string => `${t.day}|${t.code}|${t.side}|${t.quantity}|${t.amount}`;

export function importTrades(store: Store, text: string, now: Date): { added: number; skipped: number; errors: string[] } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const first = lines.findIndex((l) => l.trim() !== '');
  const header = lines[first] ?? '';
  const separator = header.includes('\t') ? '\t' : ';';
  const cells = (line: string): string[] => line.split(separator).map((c) => c.trim().replace(/^"(.*)"$/, '$1').trim());
  const names = cells(header).map(plain);
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([k, options]) => [k, names.findIndex((n) => options.includes(n))])) as Record<keyof typeof COLUMNS, number>;
  if (Object.values(at).includes(-1)) return { added: 0, skipped: 0, errors: ['Cabeçalho não reconhecido. Use data;codigo;tipo;quantidade;valor ou a planilha "Negociação" da Área do Investidor da B3.'] };

  const list = readStored(store);
  // The class of a code already known (portfolio or earlier trades) wins over the guess.
  const known = new Map<string, TradeAsset>();
  for (const p of store.listSourceInvestments()) if (p.code && p.subtype && KIND_ASSET[p.subtype]) known.set(cleanCode(p.code), KIND_ASSET[p.subtype]!);
  for (const t of readTrades(store)) known.set(t.code, t.asset);
  // Equal rows can be two real orders, so only what goes beyond the stored count is added.
  const have = new Map<string, number>();
  for (const t of list) have.set(tradeKey(t), (have.get(tradeKey(t)) ?? 0) + 1);

  const today = localDay(now.toISOString());
  const errors: string[] = [];
  const guessed = new Set<string>();
  const added: Trade[] = [];
  let skipped = 0;
  for (let i = first + 1; i < lines.length; i++) {
    if (lines[i]!.replace(/[;\t\s"]/g, '') === '') continue;
    const row = cells(lines[i]!);
    const date = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(row[at.day] ?? '');
    const day = date ? `${date[3]}-${date[2]}-${date[1]}` : '';
    const code = cleanCode(row[at.code]);
    const type = plain(row[at.side] ?? '');
    const side = type === 'compra' || type === 'c' ? 'buy' : type === 'venda' || type === 'v' ? 'sell' : null;
    const quantity = brNumber(row[at.quantity] ?? '');
    const amount = Math.round(brNumber(row[at.amount] ?? '') * 100);
    const problem = !isRealDay(day) || day > today ? 'data inválida' : !validCode(code) ? 'código não reconhecido' : side === null ? 'tipo não é compra nem venda' : !(quantity > 0) ? 'quantidade inválida' : !(amount > 0 && amount <= MAX_MONEY) ? 'valor inválido' : null;
    if (problem !== null) {
      errors.push(`Linha ${i + 1}: ${problem}.`);
      continue;
    }
    const trade: Trade = { id: newId(now), day, code, asset: known.get(code) ?? guessAsset(code), side: side!, quantity, amount, from: 'imported' };
    const n = have.get(tradeKey(trade)) ?? 0;
    if (n > 0) {
      have.set(tradeKey(trade), n - 1);
      skipped++;
      continue;
    }
    if (!known.has(code) && code.endsWith('11')) guessed.add(code);
    added.push(trade);
  }
  for (const code of guessed) errors.push(`Aviso: ${code} foi importado como fundo imobiliário. Confira, porque pode ser ETF ou unit.`);
  if (list.length + added.length > MAX_TRADES) return { added: 0, skipped, errors: [`No máximo ${MAX_TRADES} negociações.`] };
  if (added.length > 0) writeStored(store, [...list, ...added], now);
  const shown = errors.length > MAX_ERRORS ? [...errors.slice(0, MAX_ERRORS), `E mais ${errors.length - MAX_ERRORS} linhas com erro ou aviso.`] : errors;
  return { added: added.length, skipped, errors: shown };
}

/** The last business day of the following month. Banks do not open for payments on 31 December. */
function dueDay(month: string): string {
  const last = lastDayOf(nextMonth(month));
  return previousBusinessDay(last.endsWith('-12-31') ? `${last.slice(0, 4)}-12-30` : last);
}

/** Tax on a gain by slices, each at its rate. */
function sliced(gain: number, slices: TaxYear['capitalGains']): number {
  let from = 0;
  let tax = 0;
  for (const s of slices) {
    const to = s.upTo ?? Infinity;
    if (gain > from) tax += (Math.min(gain, to) - from) * s.rate;
    from = to;
  }
  return Math.round(tax);
}

interface Totals { quantity: number; amount: number }

export function tradeTaxes(
  trades: readonly Trade[],
  opening: Opening,
  rules: TaxYear,
  assetOf?: (code: string) => TradeAsset | undefined,
): { months: TradeMonth[]; positions: Array<{ code: string; asset: TradeAsset; quantity: number; cost: number }>; losses: Opening['losses']; warnings: string[] } {
  const assets = new Map<string, TradeAsset>();
  for (const t of trades) if (!assets.has(t.code)) assets.set(t.code, assetOf?.(t.code) ?? t.asset);
  const held = new Map<string, { quantity: number; cost: number }>();
  for (const p of opening.positions) {
    held.set(p.code, { quantity: p.quantity, cost: p.cost });
    if (!assets.has(p.code)) assets.set(p.code, assetOf?.(p.code) ?? guessAsset(p.code));
  }
  const losses = { ...opening.losses };
  const warnings: string[] = [];

  // Orders of one code on one day are taken together, so their order within the day does not matter.
  const days = new Map<string, { day: string; code: string; buy: Totals; sell: Totals }>();
  for (const t of trades) {
    const key = `${t.day}|${t.code}`;
    const d = days.get(key) ?? { day: t.day, code: t.code, buy: { quantity: 0, amount: 0 }, sell: { quantity: 0, amount: 0 } };
    d[t.side].quantity += t.quantity;
    d[t.side].amount += t.amount;
    days.set(key, d);
  }

  const sums = new Map<string, { stock: number; stockSales: number; swing: number; daytrade: number; fii: number; crypto: number; cryptoGains: number; cryptoSales: number }>();
  for (const { day, code, buy, sell } of [...days.values()].sort((a, b) => a.day.localeCompare(b.day) || a.code.localeCompare(b.code))) {
    const month = day.slice(0, 7);
    const m = sums.get(month) ?? { stock: 0, stockSales: 0, swing: 0, daytrade: 0, fii: 0, crypto: 0, cryptoGains: 0, cryptoSales: 0 };
    sums.set(month, m);
    const asset = assets.get(code)!;
    const share = (side: Totals, quantity: number): number => (side.quantity > 0 ? Math.round((side.amount * quantity) / side.quantity) : 0);

    // Day trade: what was bought and sold on the day. It does not touch the average price. Crypto has no such rule.
    const matched = asset === 'crypto' ? 0 : Math.min(buy.quantity, sell.quantity);
    if (matched > 0) m[asset === 'fii' ? 'fii' : 'daytrade'] += share(sell, matched) - share(buy, matched);
    // Counted in the exemption limit too: no official text says day-trade sales are left out, so the careful reading is taken.
    if (asset === 'stock') m.stockSales += share(sell, matched);

    const position = held.get(code) ?? { quantity: 0, cost: 0 };
    const bought = buy.quantity - matched;
    if (bought > EPS) {
      position.quantity += bought;
      position.cost += buy.amount - share(buy, matched);
    }
    const sold = sell.quantity - matched;
    if (sold > EPS) {
      const covered = Math.min(sold, position.quantity);
      const all = position.quantity - covered < EPS;
      const cost = all ? position.cost : Math.round((position.cost * covered) / position.quantity);
      const proceeds = share(sell, sold);
      const gain = share(sell, covered) - cost;
      position.quantity = all ? 0 : position.quantity - covered;
      position.cost -= cost;
      if (sold - covered > EPS) warnings.push(`${code} em ${day.split('-').reverse().join('/')}: venda maior que a posição conhecida. O imposto não considera a parte sem custo; informe a posição inicial ou as compras anteriores.`);
      if (asset === 'stock') {
        m.stock += gain;
        m.stockSales += proceeds;
      } else if (asset === 'crypto') {
        m.crypto += gain;
        // A loss on one sale does not take from the gain of another.
        m.cryptoGains += Math.max(0, gain);
        m.cryptoSales += proceeds;
      } else m[asset === 'fii' ? 'fii' : 'swing'] += gain;
    }
    held.set(code, position);
  }

  const offset = (bucket: keyof Opening['losses'], result: number, rate: number): number => {
    if (result < 0) {
      losses[bucket] -= result;
      return 0;
    }
    const used = Math.min(losses[bucket], result);
    losses[bucket] -= used;
    return Math.round((result - used) * rate);
  };

  const pending = { variableIncome: 0, capitalGains: 0 };
  const months: TradeMonth[] = [...sums].map(([month, m]) => {
    const stockExempt = m.stockSales <= rules.stockExemptSales && m.stock > 0;
    const cryptoExempt = m.cryptoSales <= rules.cryptoExemptSales && m.cryptoGains > 0;
    const swing = m.swing + (stockExempt ? 0 : m.stock);
    const tax = {
      swing: offset('swing', swing, rules.swingRate),
      daytrade: offset('daytrade', m.daytrade, rules.dayTradeRate),
      fii: offset('fii', m.fii, rules.fundQuotaRate),
      crypto: cryptoExempt ? 0 : sliced(m.cryptoGains, rules.capitalGains),
    };
    pending.variableIncome += tax.swing + tax.daytrade + tax.fii;
    pending.capitalGains += tax.crypto;
    const darfs: TradeMonth['darfs'] = [];
    for (const kind of ['variableIncome', 'capitalGains'] as const) {
      if (pending[kind] === 0 || pending[kind] < rules.darfMinimum) continue;
      darfs.push({ code: rules.darf[kind], amount: pending[kind] });
      pending[kind] = 0;
    }
    return {
      month,
      due: dueDay(month),
      stockSales: m.stockSales,
      cryptoSales: m.cryptoSales,
      result: { swing, daytrade: m.daytrade, fii: m.fii, crypto: m.crypto },
      exempt: { stock: stockExempt ? m.stock : 0, crypto: cryptoExempt ? m.cryptoGains : 0 },
      tax,
      darfs,
      carried: pending.variableIncome + pending.capitalGains,
    };
  });

  const positions = [...held].filter(([, p]) => p.quantity > EPS).map(([code, p]) => ({ code, asset: assets.get(code)!, quantity: p.quantity, cost: p.cost })).sort((a, b) => a.code.localeCompare(b.code));
  return { months, positions, losses, warnings };
}
