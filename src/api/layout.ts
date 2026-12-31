import type { Store } from '../store/store.ts';

/** The widgets of the main dashboard. */
export const WIDGET_IDS = ['outlook', 'balances', 'cards', 'cashflow', 'spending', 'installments', 'budget', 'networth', 'investments', 'goals', 'summary', 'calendar', 'trend', 'review', 'recent', 'freshness', 'findings'] as const;
/** The widgets of the investments dashboard. */
export const INVESTMENT_WIDGET_IDS = ['inv-total', 'inv-costs', 'inv-alloc', 'inv-months', 'inv-positions', 'inv-result', 'inv-ladder', 'inv-proceeds', 'inv-docs'] as const;
const ALL_WIDGET_IDS = [...WIDGET_IDS, ...INVESTMENT_WIDGET_IDS] as const;
export type WidgetId = (typeof ALL_WIDGET_IDS)[number];

/** The pages that are a dashboard of widgets, each with its own layout and its own widgets. */
export const PAGES = ['dashboard', 'investments'] as const;
export type Page = (typeof PAGES)[number];
export const isPage = (value: unknown): value is Page => typeof value === 'string' && (PAGES as readonly string[]).includes(value);
/** The widgets a page can show. */
export const PAGE_WIDGETS: Record<Page, readonly WidgetId[]> = { dashboard: WIDGET_IDS, investments: INVESTMENT_WIDGET_IDS };

/** Columns of the reference desktop grid (see COLUMNS in web/src/grid.ts). */
/** Moves every item up as far as it goes without touching another one, keeping the left-to-right order. The server cannot import the web grid code: the production image holds only `src`. */
function compact<T extends { id: string; x: number; y: number; w: number; h: number }>(items: T[]): T[] {
  const hits = (a: T, b: T) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const placed: T[] = [];
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    let y = 0;
    const candidate = { ...item };
    for (;;) {
      candidate.y = y;
      const hit = placed.filter((p) => hits(p, candidate));
      if (hit.length === 0) break;
      y = Math.max(...hit.map((p) => p.y + p.h));
    }
    placed.push(candidate);
  }
  return items.map((original) => placed.find((p) => p.id === original.id)!);
}

export const GRID_COLUMNS = 13;
/** A wide screen shows more columns; a saved widget may sit in any of them. */
export const MAX_GRID_COLUMNS = 36;
/** The phone layout is a stack with two half-width columns: a widget takes one or both. */
export const MOBILE_COLUMNS = 2;
/** A viewport up to this width (px) uses the mobile layout; wider ones use the desktop layout. The web app reads it for its media query, the same limit as the CSS. */
export const MOBILE_BREAKPOINT = 760;
const MAX_ITEMS = 40;
const MAX_ROWS = 500;
const MAX_HEIGHT = 40;

/** The environments that keep a layout of their own. */
export const DEVICES = ['desktop', 'mobile'] as const;
export type Device = (typeof DEVICES)[number];
export const isDevice = (value: unknown): value is Device => typeof value === 'string' && (DEVICES as readonly string[]).includes(value);

type Size = { w: number; h: number };

/**
 * Size a new widget starts with on the desktop, in grid cells (13 columns, 72 px rows).
 * Widgets that are one figure start small (a tile 3 wide and 2 tall shows the figure and one line); the rest keep room for a chart or a list.
 */
export const DEFAULT_SIZES: Record<WidgetId, Size> = {
  outlook: { w: 4, h: 7 },
  balances: { w: 3, h: 2 },
  cards: { w: 4, h: 6 },
  cashflow: { w: 4, h: 6 },
  spending: { w: 4, h: 6 },
  installments: { w: 3, h: 2 },
  budget: { w: 4, h: 5 },
  networth: { w: 3, h: 2 },
  investments: { w: 4, h: 6 },
  goals: { w: 4, h: 4 },
  summary: { w: 3, h: 2 },
  calendar: { w: 5, h: 7 },
  trend: { w: 4, h: 5 },
  'inv-total': { w: 8, h: 5 },
  'inv-costs': { w: 13, h: 4 },
  'inv-alloc': { w: 4, h: 6 },
  'inv-months': { w: 5, h: 6 },
  'inv-positions': { w: 13, h: 10 },
  'inv-result': { w: 4, h: 6 },
  'inv-ladder': { w: 9, h: 6 },
  'inv-proceeds': { w: 13, h: 8 },
  'inv-docs': { w: 13, h: 6 },
  review: { w: 2, h: 2 },
  recent: { w: 4, h: 6 },
  freshness: { w: 2, h: 2 },
  findings: { w: 2, h: 2 },
};

/**
 * Smallest size of each widget, desktop columns. A widget that is one figure or one status fits 1x1 (a short title and the figure); the other lists and charts fit 2x1 (title and figure); the ones that need a list or a calendar to make sense start higher.
 * The phone layout also uses the height (compact below 3 rows) and a width of 1 or 2 half columns.
 */
export const MIN_SIZES: Record<WidgetId, Size> = {
  outlook: { w: 2, h: 2 },
  balances: { w: 1, h: 1 },
  cards: { w: 2, h: 1 },
  cashflow: { w: 2, h: 1 },
  spending: { w: 2, h: 1 },
  installments: { w: 1, h: 1 },
  budget: { w: 2, h: 1 },
  networth: { w: 1, h: 1 },
  investments: { w: 2, h: 1 },
  goals: { w: 2, h: 1 },
  summary: { w: 1, h: 1 },
  calendar: { w: 3, h: 4 },
  trend: { w: 2, h: 2 },
  review: { w: 1, h: 1 },
  recent: { w: 2, h: 2 },
  freshness: { w: 1, h: 1 },
  findings: { w: 1, h: 1 },
  'inv-total': { w: 2, h: 2 },
  'inv-costs': { w: 3, h: 2 },
  'inv-alloc': { w: 2, h: 3 },
  'inv-months': { w: 2, h: 3 },
  'inv-positions': { w: 3, h: 3 },
  'inv-result': { w: 2, h: 3 },
  'inv-ladder': { w: 2, h: 3 },
  'inv-proceeds': { w: 3, h: 3 },
  'inv-docs': { w: 2, h: 2 },
};

/** The phone stack in reading order, with each widget's width in half columns (2 = full width) and height: 2 rows or less is the compact look. */
const MOBILE_DEFAULT: Array<[WidgetId, number, number]> = [
  ['cards', 2, 6],
  ['outlook', 2, 6],
  ['balances', 2, 2],
  ['calendar', 2, 8],
  ['summary', 1, 2],
  ['networth', 1, 2],
  ['installments', 1, 2],
  ['review', 1, 2],
  ['findings', 1, 2],
  ['freshness', 1, 2],
  ['cashflow', 2, 6],
  ['spending', 2, 6],
  ['budget', 2, 5],
  ['investments', 2, 5],
  ['goals', 2, 4],
  ['trend', 2, 5],
  ['recent', 2, 6],
];

/** The phone stack of the investments page. */
const MOBILE_INVESTMENTS: Array<[WidgetId, number, number]> = [
  ['inv-total', 2, 4],
  ['inv-costs', 2, 5],
  ['inv-positions', 2, 9],
  ['inv-alloc', 2, 6],
  ['inv-months', 2, 6],
  ['inv-result', 2, 6],
  ['inv-ladder', 2, 5],
  ['inv-proceeds', 2, 8],
  ['inv-docs', 2, 6],
];

/** Size a widget starts with when it is added to the phone layout. */
export const MOBILE_SIZES: Record<WidgetId, Size> = Object.fromEntries([...MOBILE_DEFAULT, ...MOBILE_INVESTMENTS].map(([id, w, h]) => [id, { w, h }])) as Record<WidgetId, Size>;

/** One widget on the dashboard. The same widget can appear more than once, each with its own settings. */
export interface LayoutItem {
  id: string;
  widget: WidgetId;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Settings of this widget, for example its period. */
  config?: Record<string, string>;
}

export interface Layout {
  version: 2;
  items: LayoutItem[];
}

/** The desktop layout keeps the key it always had, so a layout saved before the phone one existed still loads. */
const KEYS: Record<Page, Record<Device, string>> = {
  dashboard: { desktop: 'dashboard_layout', mobile: 'dashboard_layout_mobile' },
  investments: { desktop: 'investments_layout', mobile: 'investments_layout_mobile' },
};
/** The widget Concentração, which is now Alocação shown as bars. */
const LEGACY_CONCENTRATION = 'inv-concentration';
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const isWidgetId = (value: unknown): value is WidgetId => typeof value === 'string' && (ALL_WIDGET_IDS as readonly string[]).includes(value);
const isInt = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/** Puts widgets side by side, left to right and then down. */
function flow(entries: Array<[WidgetId, number, number]>, columns: number): LayoutItem[] {
  const items: LayoutItem[] = [];
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const [widget, w, h] of entries) {
    if (x + w > columns) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    items.push({ id: widget, widget, x, y, w, h });
    x += w;
    rowHeight = Math.max(rowHeight, h);
  }
  return items;
}

const sized = (widgets: readonly WidgetId[], sizes: Record<WidgetId, Size> = DEFAULT_SIZES): Array<[WidgetId, number, number]> => widgets.map((id) => [id, sizes[id].w, sizes[id].h]);

/**
 * Desktop default, 13 columns, every row full: a band of four figures (4+3+3+3), then the month (4), the calendar with the upcoming items (5)
 * and a column of goals over the budget (4); the cards, the cash flow and the spending (4 each) beside a rail of three 1x2 tiles; and the biggest rises (5)
 * beside the recent transactions (8).
 */
const DESKTOP_DEFAULT: Array<[WidgetId, number, number, number, number]> = [
  ['balances', 0, 0, 4, 2],
  ['summary', 4, 0, 3, 2],
  ['networth', 7, 0, 3, 2],
  ['installments', 10, 0, 3, 2],
  ['outlook', 0, 2, 4, 7],
  ['calendar', 4, 2, 5, 7],
  ['goals', 9, 2, 4, 3],
  ['budget', 9, 5, 4, 4],
  ['cards', 0, 9, 4, 6],
  ['cashflow', 4, 9, 4, 6],
  ['spending', 8, 9, 4, 6],
  ['review', 12, 9, 1, 2],
  ['findings', 12, 11, 1, 2],
  ['freshness', 12, 13, 1, 2],
  ['trend', 0, 15, 4, 6],
  ['investments', 4, 15, 4, 6],
  ['recent', 8, 15, 5, 6],
];

/** Desktop default of the investments page: the figures and the monthly applications, what needs the owner (costs), the shares and the results, the positions, then the dates and the proventos. */
const INVESTMENTS_DEFAULT: Array<[WidgetId, number, number, number, number]> = [
  ['inv-total', 0, 0, 8, 6],
  ['inv-months', 8, 0, 5, 6],
  ['inv-costs', 0, 6, 13, 2],
  ['inv-alloc', 0, 8, 8, 4],
  ['inv-result', 8, 8, 5, 4],
  ['inv-positions', 0, 12, 13, 10],
  ['inv-ladder', 0, 22, 13, 4],
  ['inv-proceeds', 0, 26, 13, 8],
  ['inv-docs', 0, 34, 13, 6],
];

export function defaultLayout(device: Device = 'desktop', page: Page = 'dashboard'): Layout {
  if (page === 'investments') return { version: 2, items: device === 'mobile' ? flow(MOBILE_INVESTMENTS, MOBILE_COLUMNS) : INVESTMENTS_DEFAULT.map(([widget, x, y, w, h]) => ({ id: widget, widget, x, y, w, h })) };
  return device === 'mobile' ? { version: 2, items: flow(MOBILE_DEFAULT, MOBILE_COLUMNS) } : { version: 2, items: DESKTOP_DEFAULT.map(([widget, x, y, w, h]) => ({ id: widget, widget, x, y, w, h })) };
}

function parseConfig(value: unknown): Record<string, string> | undefined | null {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 10) return null;
  const out: Record<string, string> = {};
  for (const [key, v] of entries) {
    if (typeof v !== 'string' || v.length > 80 || key.length > 30) return null;
    out[key] = v;
  }
  return out;
}

/**
 * Accepts the current layout, and the older list of { id, hidden } (hidden ones are dropped, the rest are placed in order).
 * Returns null when the shape is wrong. Unknown widgets are dropped.
 */
export function parseLayout(value: unknown, device: Device = 'desktop', page: Page = 'dashboard'): Layout | null {
  const columns = device === 'mobile' ? MOBILE_COLUMNS : MAX_GRID_COLUMNS;
  if (value === null || typeof value !== 'object') return null;
  const record = value as { version?: unknown; items?: unknown; widgets?: unknown };

  if (Array.isArray(record.widgets) && record.items === undefined) {
    const seen = new Set<WidgetId>();
    const order: WidgetId[] = [];
    for (const entry of record.widgets) {
      if (entry === null || typeof entry !== 'object') return null;
      const { id, hidden } = entry as { id?: unknown; hidden?: unknown };
      if (typeof hidden !== 'boolean') return null;
      if (isWidgetId(id) && PAGE_WIDGETS[page].includes(id) && !seen.has(id) && !hidden) {
        seen.add(id);
        order.push(id);
      }
    }
    return { version: 2, items: device === 'mobile' ? flow(sized(order, MOBILE_SIZES), MOBILE_COLUMNS) : flow(sized(order), GRID_COLUMNS) };
  }

  if (record.version !== 2 || !Array.isArray(record.items) || record.items.length > MAX_ITEMS) return null;
  // Concentração became a way to show Alocação: a saved one turns into Alocação in bars, unless the page already has an Alocação.
  const hasAlloc = record.items.some((raw) => raw !== null && typeof raw === 'object' && (raw as { widget?: unknown }).widget === 'inv-alloc');
  const ids = new Set<string>();
  const items: LayoutItem[] = [];
  let dropped = false;
  for (const raw of record.items) {
    if (raw === null || typeof raw !== 'object') return null;
    const fields = raw as Record<string, unknown>;
    const legacy = page === 'investments' && fields.widget === LEGACY_CONCENTRATION;
    if (legacy && hasAlloc) {
      dropped = true;
      continue;
    }
    const { id, x, y, w, h } = fields;
    const widget = legacy ? 'inv-alloc' : fields.widget;
    const config = legacy ? { ...(isRecord(fields.config) ? fields.config : {}), view: 'bars', by: isRecord(fields.config) && typeof fields.config.by === 'string' ? fields.config.by : 'indexer' } : fields.config;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(id) || ids.has(id)) return null;
    if (!isInt(x, 0, columns - 1) || !isInt(y, 0, MAX_ROWS) || !isInt(w, 1, columns) || !isInt(h, 1, MAX_HEIGHT) || x + w > columns) return null;
    const parsedConfig = parseConfig(config);
    if (parsedConfig === null) return null;
    if (!isWidgetId(widget) || !PAGE_WIDGETS[page].includes(widget)) {
      // A widget that no longer exists (such as the old "upcoming") is left out; the ones below it move up into the hole.
      dropped = true;
      continue;
    }
    // A widget cannot be saved smaller than its minimum (the phone layout has its own sizes).
    if (device === 'desktop' && (w < MIN_SIZES[widget].w || h < MIN_SIZES[widget].h)) return null;
    ids.add(id);
    items.push(parsedConfig === undefined ? { id, widget, x, y, w, h } : { id, widget, x, y, w, h, config: parsedConfig });
  }
  return { version: 2, items: dropped && device === 'desktop' ? compact(items) : items };
}

/** The saved layout of this environment, or its default when nothing valid is saved. */
export function loadLayout(store: Store, device: Device = 'desktop', page: Page = 'dashboard'): Layout {
  const raw = store.getSetting(KEYS[page][device]);
  if (raw === null) return defaultLayout(device, page);
  try {
    return parseLayout(JSON.parse(raw), device, page) ?? defaultLayout(device, page);
  } catch {
    return defaultLayout(device, page);
  }
}

export function saveLayout(store: Store, layout: Layout, now: Date, device: Device = 'desktop', page: Page = 'dashboard'): void {
  store.setSetting(KEYS[page][device], JSON.stringify(layout), now.toISOString());
}
