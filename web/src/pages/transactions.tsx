import { Fragment } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, type ExplorerResult } from '../api.ts';
import { brl, count, localDay, monthName, plural, signedBrl } from '../format.ts';
import { accountLabel } from '../names.ts';
import { useLoad } from '../hooks.ts';
import { ManualForm } from '../ManualForm.tsx';
import { Select } from '../Select.tsx';
import { DateRangePicker } from '../DateRangePicker.tsx';
import { CycleSelect } from '../CycleSelect.tsx';
import { AmountSlider } from '../AmountSlider.tsx';
import { InstitutionTree } from '../InstitutionTree.tsx';
import { Info } from '../Info.tsx';
import { Popover } from '../Popover.tsx';
import { newRows, toggleId, withRange } from '../row-selection.ts';
import { patchParams, type Route } from '../router.ts';
import { Checkbox } from '../Checkbox.tsx';
import { boxState } from '../checkbox.ts';
import { CategorySelect } from '../CategorySelect.tsx';
import { CheckIcon, EyeOffIcon, MoreIcon, PlusIcon, UndoIcon, XIcon } from '../icons.tsx';
import { Button, Chip, Tabs } from '../ds.tsx';
import { Dialog } from '../Dialog.tsx';
import { askConfirm } from '../confirm.ts';
import { offerUndo } from '../undo.ts';
import { CheckList, Go, Loading, Section, STATE_LABEL, Switch, TxGroupRow, TxRow } from '../ui.tsx';
import { groupByDay } from './tx-days.ts';
import { foldRows, isFeeRow, type Entry } from './tx-groups.ts';
import { dayMonth } from '../format.ts';
import { BILL_TIP, billPaymentNote, countNote, ESTIMATED_TIP, estimatedNote, INTERNAL_TIP, internalNote, tileSums } from './page-logic.ts';

type Row = ExplorerResult['items'][number];

const DAY_KEY = 'gmf.txByDay';
const CATEGORY_KEY = 'gmf.txByCategory';
const FEES_KEY = 'gmf.txHideFees';
const SORTS = [
  { value: 'date_desc', label: 'Mais recentes' },
  { value: 'date_asc', label: 'Mais antigas' },
  { value: 'amount_desc', label: 'Maior valor' },
  { value: 'amount_asc', label: 'Menor valor' },
];

const SOURCE_LABEL: Record<string, string> = { pluggy: 'Meu Pluggy', pdf: 'Fatura em PDF', manual: 'Lançamento manual' };
/** The states the "ignoradas" switch stands for; the other states stay in the URL (old links, chips) but have no control. */
const HIDDEN_STATES = ['ignored', 'stale_pending'];

const PAGE = 50;
/** The server answers up to 500 rows per request. */
const MAX_REQUEST = 500;

const SHORTCUTS = 'Segure uma linha para selecionar\nX ou Espaço: marca a linha\nShift + clique ou seta: intervalo\nCtrl/Cmd + A: todas as carregadas\nEsc: sair da seleção';

const Icon = ({ children }: { children: preact.ComponentChildren }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {children}
  </svg>
);

const TagIcon = () => (
  <Icon>
    <path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z" />
    <path d="M7.5 7.5h.01" />
  </Icon>
);
const StatusIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="9" />
    <path d="M8 12l3 3 5-6" />
  </Icon>
);
const CardIcon = () => (
  <Icon>
    <rect x="3" y="5" width="18" height="14" rx="2.5" />
    <path d="M3 10h18M7 15h3" />
  </Icon>
);
const FilterIcon = () => (
  <Icon>
    <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
    <circle cx="16" cy="7" r="2" />
    <circle cx="8" cy="17" r="2" />
  </Icon>
);

/** Transaction explorer. Every filter lives in the URL, so a link from a widget opens it already scoped. */
export function TransactionsPage({ route, now, hidden }: { route: Route; now: Date; hidden: boolean }) {
  const p = route.params;
  const [text, setText] = useState(p.get('q') ?? '');
  const [sheet, setSheet] = useState(false);
  // The timeline view (a dot per day, a line through its rows) is the owner's choice and stays between visits.
  const [byDay, setByDay] = useState(() => localStorage.getItem(DAY_KEY) === '1');
  const [byCategory, setByCategory] = useState(() => localStorage.getItem(CATEGORY_KEY) === '1');
  const [hideFees, setHideFees] = useState(() => localStorage.getItem(FEES_KEY) === '1');
  const [opened, setOpened] = useState<string[]>([]);
  const [adding, setAdding] = useState(p.get('new') === '1');
  const [version, setVersion] = useState(0);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [similar, setSimilar] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const key = [...p.entries()].filter(([k]) => k !== 'tx').map(([k, v]) => `${k}=${v}`).sort().join('&');

  useEffect(() => setPicked([]), [key]);
  useEffect(() => setText(p.get('q') ?? ''), [p.get('q')]);
  useEffect(() => {
    if (text === (p.get('q') ?? '')) return;
    const timer = setTimeout(() => patchParams({ q: text || null }), 350);
    return () => clearTimeout(timer);
  }, [text]);

  const query = new URLSearchParams();
  p.forEach((v, k) => k !== 'tx' && k !== 'offset' && query.append(k, v));
  query.set('limit', String(PAGE));
  if (p.getAll('state').some((s) => HIDDEN_STATES.includes(s))) query.set('includeExcluded', 'true');
  const { data, error, loading } = useLoad(() => api.explore(query), [query.toString(), version]);
  const cards = useLoad(() => api.cards(), []);

  // ---------- infinite scroll ----------
  // `data` is the first page and feeds the tiles, so they stay put while later pages load. `extra` holds the pages after it.
  const [extra, setExtra] = useState<{ key: string; rows: Row[]; done: boolean; after: ExplorerResult | null }>({ key: '', rows: [], done: false, after: null });
  const [busy, setBusy] = useState(false);
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  const generation = useRef(0);
  const more = extra.key === key ? extra.rows : [];
  const rows: Row[] = data ? [...data.items, ...more] : [];
  const done = extra.key === key && extra.done;

  // A new first page (other filters, or a change made elsewhere) cancels what was still on its way.
  useEffect(() => {
    generation.current++;
    setBusy(false);
  }, [key, data]);

  useEffect(() => {
    if (!sentinel) return;
    const watcher = new IntersectionObserver(([entry]) => setNear(entry?.isIntersecting ?? false), { rootMargin: '600px' });
    watcher.observe(sentinel);
    return () => watcher.disconnect();
  }, [sentinel]);

  const fetchRows = (offset: number, limit: number) => {
    const q = new URLSearchParams(query);
    q.set('offset', String(offset));
    q.set('limit', String(limit));
    return api.explore(q);
  };

  useEffect(() => {
    if (!near || busy || loading || !data || done || rows.length >= data.total) return;
    const mine = generation.current;
    setBusy(true);
    fetchRows(rows.length, PAGE)
      .then((r) => {
        if (generation.current !== mine) return;
        const fresh = newRows(rows, r.items);
        setExtra({ key, rows: [...more, ...fresh], done: fresh.length === 0 || r.items.length < PAGE, after: data });
        setBusy(false);
      })
      .catch((e: unknown) => {
        if (generation.current !== mine) return;
        setNote(e instanceof Error ? e.message : 'Não foi possível carregar mais.');
        setExtra({ key, rows: more, done: true, after: data });
        setBusy(false);
      });
  }, [near, busy, loading, data, rows.length, done]);

  // After a change elsewhere (a bulk edit, the drawer) the first page is fresh. The pages loaded after it are reloaded in one request so the
  // list keeps its length and the scroll stays; what left the list (ignored, another category under a filter) is dropped from the selection.
  useEffect(() => {
    if (!data) return;
    const mine = generation.current;
    const settle = (shown: Row[]) => {
      const ids = new Set(shown.map((t) => t.id));
      setPicked((current) => (current.every((id) => ids.has(id)) ? current : current.filter((id) => ids.has(id))));
    };
    if (extra.key !== key || extra.rows.length === 0 || extra.after === data) {
      if (extra.key !== key || extra.rows.length === 0) settle(data.items);
      return;
    }
    fetchRows(PAGE, Math.min(MAX_REQUEST, extra.rows.length))
      .then((r) => {
        if (generation.current !== mine) return;
        setExtra({ key, rows: r.items, done: r.items.length < extra.rows.length, after: data });
        settle([...data.items, ...r.items]);
      })
      .catch(() => generation.current === mine && setExtra({ key, rows: [], done: false, after: data }));
  }, [data]);

  // ---------- selection ----------
  // Estimated installments are not real records: they have no category, status or bill of their own to change.
  const pickable = rows.filter((t) => !t.estimated && !(hideFees && isFeeRow(t)));
  const order = pickable.map((t) => t.id);
  const anchor = useRef<{ id: string; base: string[] } | null>(null);
  const hovered = useRef<string | null>(null);
  const toggleRow = (id: string, shift: boolean) => {
    if (shift && anchor.current) {
      setPicked(withRange(anchor.current.base, order, anchor.current.id, id));
      return;
    }
    const next = toggleId(picked, id);
    anchor.current = { id, base: next };
    setPicked(next);
  };
  const enter = (id: string) => {
    setPicking(true);
    const next = picked.includes(id) ? picked : [...picked, id];
    anchor.current = { id, base: next };
    setPicked(next);
  };
  const leave = () => {
    setPicking(false);
    setPicked([]);
    setNote(null);
    anchor.current = null;
  };

  const onListKey = (e: KeyboardEvent) => {
    const li = e.target instanceof HTMLElement && e.target.matches('li.tx') ? e.target : null;
    if (!li) return;
    const id = li.dataset.id;
    if (e.key === 'x' || e.key === ' ') {
      if (!id) return;
      e.preventDefault();
      if (!picking) setPicking(true);
      if (order.includes(id)) toggleRow(id, e.shiftKey);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const down = e.key === 'ArrowDown';
      let next = (down ? li.nextElementSibling : li.previousElementSibling) as HTMLElement | null;
      // A day heading in between is not a row: step over it.
      while (next && !next.matches('li.tx')) next = (down ? next.nextElementSibling : next.previousElementSibling) as HTMLElement | null;
      if (!next) return;
      e.preventDefault();
      next.focus();
      if (e.shiftKey && id && next.dataset.id && order.includes(next.dataset.id)) {
        if (!picking) setPicking(true);
        if (!anchor.current) anchor.current = { id, base: picked };
        setPicked(withRange(anchor.current.base, order, anchor.current.id, next.dataset.id));
      }
    }
  };

  const drawerOpen = p.get('tx') !== null;
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      // Only with nothing else in use: not while typing, in a menu or beside the drawer.
      const free = target === document.body || target.closest('.tx-list') !== null;
      if (e.defaultPrevented || drawerOpen || !free) return;
      if (e.key === 'Escape') leave();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setPicked(order);
      } else if ((e.key === 'x' || e.key === ' ') && hovered.current && order.includes(hovered.current)) {
        e.preventDefault();
        toggleRow(hovered.current, e.shiftKey);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const bulk = async (change: Parameters<typeof api.bulkEdit>[1]) => {
    setNote(null);
    try {
      const r = await api.bulkEdit(picked, change, { applyToSimilar: similar && typeof (change as { category?: unknown }).category === 'string' });
      // Like in the drawer, the option is turned off after a save so the next change does not create rules by accident.
      if ('category' in change) setSimilar(false);
      // Moving to a bill only applies to card purchases, so the skipped ones are named by that reason.
      const skipped = 'cycleKey' in change ? `${r.skipped} não ${r.skipped === 1 ? 'é' : 'são'} de cartão` : `${r.skipped} não se aplica${r.skipped === 1 ? '' : 'm'}`;
      const ruled = r.ruled ? ` Regra salva para ${r.ruled} ${r.ruled === 1 ? 'descrição' : 'descrições'}, que vale também para as próximas.` : '';
      setNote(`${r.changed} alterada${r.changed === 1 ? '' : 's'}${r.skipped > 0 ? `, ${skipped}` : ''}.${ruled}`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'Não foi possível alterar.');
    }
  };

  // Ignoring can be reverted, so it is done at once with "Desfazer"; above 20 rows it asks first, like any change in bulk.
  const ignore = async () => {
    const ids = rows.filter((t) => picked.includes(t.id) && t.state !== 'ignored').map((t) => t.id);
    if (picked.length > 20 && !(await askConfirm({ message: `Ignorar ${count(picked.length)} transações? Elas saem dos totais até você restaurar.`, action: 'Ignorar' }))) return;
    await bulk({ ignored: true });
    if (ids.length > 0) offerUndo({ message: `${count(ids.length)} ${plural(ids.length, 'transação ignorada', 'transações ignoradas')}.`, undo: () => api.bulkEdit(ids, { ignored: false }) });
  };

  // ---------- filters ----------
  const set = (updates: Record<string, string | string[] | null | undefined>) => patchParams(updates);
  const kind = p.get('kind') ?? 'all';
  const categories = p.getAll('category');
  const institutions = p.getAll('institution');
  const accountIds = p.getAll('accountId');
  const states = p.getAll('state');
  const sources = p.getAll('source');
  const origins = p.getAll('origin');
  const showHidden = states.some((s) => HIDDEN_STATES.includes(s));
  const flag = (name: string) => p.get(name) === 'true';
  const toggleFlag = (name: string) => (on: boolean) => set({ [name]: on ? 'true' : null });
  // Filtered to one bill, the payment of that bill stays in the list but not in the totals.
  const byBill = p.get('cycle') !== null;
  // Card payments, moves between own accounts and investments stay in the list but not in the totals, unless the list is only investments.
  const sums = data ? tileSums(data.sums, data.internal, byBill || !flag('investmentsOnly')) : { income: 0, expense: 0, net: 0 };
  const resultNote = data ? (byBill ? billPaymentNote(data.internal, hidden) : internalNote(data.internal, hidden)) : null;
  const estimated = data ? estimatedNote(data.estimated, hidden) : null;
  const typeActive = (kind !== 'all' ? 1 : 0) + (p.get('status') ? 1 : 0) + (p.get('installment') ? 1 : 0) + (p.get('recurrence') ? 1 : 0) + sources.length + states.length + ['spendingOnly', 'investmentsOnly', 'future', 'international', 'uncategorized', 'named', 'refunded', 'netSpending', 'hideOwnTransfers'].filter(flag).length;
  const accountLabelOf = (id: string) => {
    const f = data?.facets.accounts.find((a) => a.id === id);
    return f ? accountLabel(f) : 'Conta';
  };
  // "Limpar" drops the filters but keeps the period (and the order), which are not filters but the frame the list is read in.
  const clearFilters = () => set(Object.fromEntries([...new Set(p.keys())].filter((k) => !['from', 'to', 'sort', 'tx', 'offset', 'new'].includes(k)).map((k) => [k, null])));
  const active = [
    ...categories.map((c) => ({ label: c || 'Sem categoria', remove: () => set({ category: categories.filter((x) => x !== c) }) })),
    ...institutions.map((c) => ({ label: c, remove: () => set({ institution: institutions.filter((x) => x !== c) }) })),
    ...accountIds.map((c) => ({ label: accountLabelOf(c), remove: () => set({ accountId: accountIds.filter((x) => x !== c) }) })),
    ...states.map((c) => ({ label: STATE_LABEL[c] ?? c, remove: () => set({ state: states.filter((x) => x !== c) }) })),
    ...sources.map((c) => ({ label: SOURCE_LABEL[c] ?? c, remove: () => set({ source: sources.filter((x) => x !== c) }) })),
    ...origins.map((c) => ({ label: `Origem: ${c}`, remove: () => set({ origin: origins.filter((x) => x !== c) }) })),
    ...(p.get('merchant') ? [{ label: `Estabelecimento: ${p.get('merchant')}`, remove: () => set({ merchant: null }) }] : []),
    ...(p.get('cycle') ? [{ label: p.get('cycle') === 'open' ? 'Fatura em aberto' : `Fatura ${monthName(p.get('cycle')!)}`, remove: () => set({ cycle: null }) }] : []),
    ...(p.get('status') ? [{ label: p.get('status') === 'pending' ? 'Só pendentes' : 'Só lançadas', remove: () => set({ status: null }) }] : []),
    ...(p.get('installment') ? [{ label: p.get('installment') === 'only' ? 'Só parceladas' : 'Sem parcelas', remove: () => set({ installment: null }) }] : []),
    ...(p.get('min') || p.get('max') ? [{ label: `Valor ${p.get('min') ? `de ${brl(Number(p.get('min')), hidden)}` : ''} ${p.get('max') ? `até ${brl(Number(p.get('max')), hidden)}` : ''}`.trim(), remove: () => set({ min: null, max: null }) }] : []),
    ...(flag('future') ? [{ label: 'Com datas futuras', remove: () => set({ future: null }) }] : []),
    ...(flag('spendingOnly') ? [{ label: 'Só gastos reais', remove: () => set({ spendingOnly: null }) }] : []),
    ...(flag('international') ? [{ label: 'Compras internacionais', remove: () => set({ international: null }) }] : []),
    ...(flag('uncategorized') ? [{ label: 'Só sem categoria', remove: () => set({ uncategorized: null }) }] : []),
    ...(flag('named') ? [{ label: 'Só com nome seu', remove: () => set({ named: null }) }] : []),
    ...(flag('refunded') ? [{ label: 'Só estornadas', remove: () => set({ refunded: null }) }] : []),
    ...(p.get('recurrence') ? [{ label: p.get('recurrence') === 'subscription' ? 'Só assinaturas' : p.get('recurrence') === 'recurring' ? 'Só outras recorrentes' : 'Assinaturas e recorrentes', remove: () => set({ recurrence: null }) }] : []),
    ...(flag('netSpending') ? [{ label: 'Compras menos estornos', remove: () => set({ netSpending: null }) }] : []),
    ...(flag('investmentsOnly') ? [{ label: 'Só investimentos', remove: () => set({ investmentsOnly: null }) }] : []),
    ...(flag('hideOwnTransfers') ? [{ label: 'Sem transf. entre suas contas', remove: () => set({ hideOwnTransfers: null }) }] : []),
  ];

  const segmented = (label: string, name: string, current: string, options: Array<[string, string]>) => (
    <div class="ffield">
      <span class="muted">{label}</span>
      <Tabs kind="seg" label={label} value={current} items={options.map(([id, text]) => ({ id, label: text }))} onChange={(value) => set({ [name]: value === '' ? null : value })} />
    </div>
  );

  const panel = (
    <div class="filter-panel">
      <Section
        title="Tipo e status"
        active={typeActive}
        onClear={() => set({ kind: null, status: null, installment: null, recurrence: null, source: null, state: null, spendingOnly: null, investmentsOnly: null, future: null, international: null, uncategorized: null, named: null, refunded: null, netSpending: null, hideOwnTransfers: null })}
      >
        {segmented('Tipo', 'kind', kind === 'all' ? '' : kind, [['', 'Todas'], ['expense', 'Gastos'], ['income', 'Entradas']])}
        {segmented('Status', 'status', p.get('status') ?? '', [['', 'Todos'], ['posted', 'Lançadas'], ['pending', 'Pendentes']])}
        {segmented('Parcelas', 'installment', p.get('installment') ?? '', [['', 'Todas'], ['only', 'Só parceladas'], ['none', 'Sem parcelas']])}
        <div class="ffield">
          <span class="muted">Recorrência</span>
          <Select
            ariaLabel="Recorrência"
            value={p.get('recurrence') ?? ''}
            emptyLabel="Todas"
            options={[{ value: 'any', label: 'Assinaturas e recorrentes' }, { value: 'subscription', label: 'Só assinaturas' }, { value: 'recurring', label: 'Só outras recorrentes' }]}
            onChange={(value) => set({ recurrence: value || null })}
          />
        </div>
        <div class="ffield">
          <span class="muted">Fonte</span>
          <CheckList options={(data?.facets.sources ?? []).map((f) => ({ value: f.name, label: SOURCE_LABEL[f.name] ?? f.name, count: f.count }))} selected={sources} onChange={(v) => set({ source: v })} searchable={false} clearable={false} />
        </div>
        <div class="ffield">
          <span class="muted">Opções</span>
          <div class="switches">
          <Switch label="Só gastos reais" checked={flag('spendingOnly')} onChange={toggleFlag('spendingOnly')} title="Sem pagar fatura, transferir entre contas ou investir" />
          <Switch label="Só investimentos" checked={flag('investmentsOnly')} onChange={toggleFlag('investmentsOnly')} title="Aportes, resgates, compras e vendas de papéis e rendimentos" />
          <Switch label="Incluir datas futuras" checked={flag('future')} onChange={toggleFlag('future')} title="Mostra parcelas previstas" />
          <Switch label="Compras internacionais" checked={flag('international')} onChange={toggleFlag('international')} title="Só compras com valor em outra moeda" />
          <Switch
            label="Mostrar ignoradas"
            checked={showHidden}
            onChange={(on) => set({ state: [...states.filter((s) => !HIDDEN_STATES.includes(s)), ...(on ? HIDDEN_STATES : [])] })}
            title="Mostra também as ignoradas por você e as pendentes que o banco não mostra mais (fora dos totais)"
          />
          </div>
        </div>
        <div class="ffield">
          <span class="muted">Mais filtros</span>
          <div class="switches">
            <Switch label="Só sem categoria" checked={flag('uncategorized')} onChange={toggleFlag('uncategorized')} />
            <Switch label="Só com nome seu" checked={flag('named')} onChange={toggleFlag('named')} title="Compras a que você deu um nome próprio" />
            <Switch label="Só estornadas" checked={flag('refunded')} onChange={toggleFlag('refunded')} title="Compras que tiveram estorno" />
            <Switch
              label="Só parcelas a vencer"
              checked={flag('future') && p.get('installment') === 'only'}
              onChange={(on) => set({ future: on ? 'true' : null, installment: on ? 'only' : null })}
              title="Parcelas previstas, com data futura"
            />
          </div>
        </div>
      </Section>
      <Section title="Instituições e contas" active={institutions.length + accountIds.length} onClear={() => set({ institution: null, accountId: null })}>
        <InstitutionTree
          institutions={data?.facets.institutions ?? []}
          accounts={data?.facets.accounts ?? []}
          selectedInstitutions={institutions}
          selectedAccounts={accountIds}
          onChange={(next) => set(next)}
        />
      </Section>
      <Section title="Categorias" active={categories.length} onClear={() => set({ category: null })}>
        <CheckList options={(data?.facets.categories ?? []).map((f) => ({ value: f.name, label: f.name, count: f.count }))} selected={categories} onChange={(v) => set({ category: v })} clearable={false} />
      </Section>
      <Section title="Valor" active={p.get('min') || p.get('max') ? 1 : 0} onClear={() => set({ min: null, max: null })}>
        {data && (
          <AmountSlider
            range={data.amountRange}
            min={p.get('min') ? Number(p.get('min')) : null}
            max={p.get('max') ? Number(p.get('max')) : null}
            hidden={hidden}
            onCommit={(bounds) => set({ min: bounds.min === null ? null : String(bounds.min), max: bounds.max === null ? null : String(bounds.max) })}
          />
        )}
      </Section>
      <Section title="Origem e destino" active={origins.length + (p.get('merchant') ? 1 : 0)} onClear={() => set({ origin: null, merchant: null })}>
        <CheckList options={(data?.facets.origins ?? []).map((f) => ({ value: f.name, label: f.name, count: f.count }))} selected={origins} onChange={(v) => set({ origin: v })} clearable={false} />
      </Section>
    </div>
  );

  const sortValue = p.get('sort') ?? 'date_desc';
  const byDate = sortValue.startsWith('date');
  const grouped = byDay && byDate;
  const renderRow = (t: Row, sub = false) => (
    <TxRow key={t.id} t={t} sub={sub} compact={isFeeRow(t)} hidden={hidden} onOpen={(id) => patchParams({ tx: id })} pick={{ on: picked.includes(t.id), active: picking, toggle: (shift) => toggleRow(t.id, shift), hold: () => enter(t.id) }} />
  );
  // Selecting works on the transactions themselves, so nothing is folded while it is on.
  const entries: Array<Entry<Row>> = picking
    ? rows.filter((t) => !(hideFees && isFeeRow(t))).map((row) => ({ kind: 'row', id: row.id, lead: row, rows: [row], row }))
    : foldRows(rows, { hideFees, byCategory: byCategory && byDate });
  const days = grouped
    ? groupByDay(entries.map((entry) => ({ occurredAt: entry.lead.occurredAt, state: 'confirmed', amount: entry.rows.reduce((sum, t) => (t.state === 'ignored' || t.state === 'stale_pending' || t.estimated ? sum : sum + t.amount), 0), entry })), localDay(new Date().toISOString()))
    : [];
  const flip = (id: string) => setOpened((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id]));
  const accountName = (t: Row) => accountLabel(t.account);
  const renderEntry = (entry: Entry<Row>, sub = false): preact.ComponentChildren => {
    if (entry.kind === 'row') return entry.hidden ? null : renderRow(entry.row, sub);
    const open = opened.includes(entry.id);
    const day = grouped ? null : dayMonth(localDay(entry.lead.occurredAt));
    const head = (props: Omit<Parameters<typeof TxGroupRow>[0], 'open' | 'onToggle' | 'sub' | 'day'>) => <TxGroupRow {...props} day={day} sub={sub} open={open} onToggle={() => flip(entry.id)} />;
    if (entry.kind === 'asset') {
      return (
        <Fragment key={entry.id}>
          {head({ title: entry.main.title ?? entry.main.description, meta: [entry.taxes !== 0 ? `impostos ${brl(Math.abs(entry.taxes), hidden)}` : null, `líquido ${brl(Math.abs(entry.net), hidden)}`], amount: signedBrl(entry.main.amount, hidden), tone: entry.main.amount > 0 ? 'good' : 'plain' })}
          {open && entry.rows.map((t) => renderRow(t, true))}
        </Fragment>
      );
    }
    if (entry.kind === 'pair') {
      return (
        <Fragment key={entry.id}>
          {head({ title: `${accountName(entry.out)} → ${accountName(entry.in)}`, meta: [entry.lead.category ?? 'Sem categoria'], amount: brl(entry.in.amount, hidden), tone: 'muted' })}
          {open && entry.rows.map((t) => renderRow(t, true))}
        </Fragment>
      );
    }
    const net = entry.rows.reduce((sum, t) => sum + t.amount, 0);
    return (
      <Fragment key={entry.id}>
        {head({ title: entry.category ?? 'Sem categoria', count: entry.items.length, meta: [], amount: signedBrl(net, hidden), tone: net > 0 ? 'good' : 'plain' })}
        {open && entry.items.map((item) => renderEntry(item, true))}
      </Fragment>
    );
  };
  const some = picked.length > 0;
  const bulkBar = (
    <div class="bulk-bar" role="toolbar" aria-label="Ações nas selecionadas">
      <button type="button" class="icon-btn bulk-exit" aria-label="Sair da seleção" data-tip="Sair da seleção (Esc)" onClick={leave}>
        <XIcon />
      </button>
      <Checkbox state={boxState(picked.length, pickable.length)} label="Selecionar todas as carregadas" onChange={(on) => setPicked(on ? order : [])} />
      <span class="bulk-count" aria-label={`${picked.length} ${plural(picked.length, 'selecionada', 'selecionadas')}`} data-tip={data && data.total > rows.length ? `${count(rows.length)} de ${count(data.total)} no filtro; role a lista para carregar mais.` : undefined}>
        {count(picked.length)}
        <span class="bulk-word"> {plural(picked.length, 'selecionada', 'selecionadas')}</span>
        <span class="bulk-short"> sel.</span>
      </span>
      {picked.length < pickable.length && (
        <Button variant="link" class="bulk-all" onClick={() => setPicked(order)}>
          Todas as {count(pickable.length)} carregadas
        </Button>
      )}
      <span class="grow" />
      <CategorySelect class="bulk-select" ariaLabel="Categoria das selecionadas" placeholder="Categoria" icon={<TagIcon />} tip="Mudar a categoria" disabled={!some} value="" onChange={(category) => category !== '' && some && void bulk({ category })} />
      <Select
        class="bulk-select"
        ariaLabel="Status das selecionadas"
        placeholder="Status"
        icon={<StatusIcon />}
        tip="Mudar o status"
        value=""
        disabled={!some}
        options={[{ value: 'posted', label: 'Marcar lançadas' }, { value: 'pending', label: 'Marcar pendentes' }, { value: 'source', label: 'Status como a fonte diz' }]}
        onChange={(value) => value !== '' && void bulk({ status: value === 'source' ? null : (value as 'posted' | 'pending') })}
      />
      <Select
        class="bulk-select"
        ariaLabel="Mover as selecionadas para a fatura"
        placeholder="Fatura"
        icon={<CardIcon />}
        tip="Mover para uma fatura"
        value=""
        disabled={!some}
        options={[{ value: 'auto', label: 'Voltar ao automático' }, ...(cards.data?.cycles ?? []).map((c) => ({ value: c, label: `Fatura com venc. ${monthName(c)}` }))]}
        onChange={(value) => value !== '' && void bulk({ cycleKey: value === 'auto' ? null : value })}
      />
      <Chip icon={<EyeOffIcon />} aria-label="Ignorar" data-tip="Ignorar: sai dos totais até você restaurar" disabled={!some} onClick={() => void ignore()}>
        <span class="bulk-label">Ignorar</span>
      </Chip>
      <Chip icon={<UndoIcon />} aria-label="Restaurar" data-tip="Restaurar: volta aos totais" disabled={!some} onClick={() => void bulk({ ignored: false })}>
        <span class="bulk-label">Restaurar</span>
      </Chip>
      <Popover
        menu
        align="right"
        class="chip with-icon"
        label="Mais ações"
        trigger={
          <>
            <MoreIcon />
            <span class="bulk-label">Mais</span>
          </>
        }
      >
        {(close) => (
          <div class="menu" role="menu" aria-label="Mais ações">
            <button type="button" role="menuitemcheckbox" aria-checked={similar} class={similar ? 'menu-item on' : 'menu-item'} onClick={() => setSimilar(!similar)}>
              Valer também para as de mesma descrição
              <span class="menu-box" aria-hidden="true">
                <CheckIcon />
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              class="menu-item"
              disabled={!some}
              onClick={() => {
                close();
                void bulk({ category: null });
              }}
            >
              Voltar à categoria da fonte
            </button>
          </div>
        )}
      </Popover>
    </div>
  );
  return (
    <div class="page-body">
      <h1 class="page-title">Transações</h1>
      {adding && (
        <ManualForm
          now={now}
          onCancel={() => {
            setAdding(false);
            patchParams({ new: null });
          }}
          onSaved={(id) => {
            setAdding(false);
            setVersion((n) => n + 1);
            patchParams({ tx: id, new: null });
          }}
        />
      )}
      <div class="pickers">
        <DateRangePicker from={p.get('from') ?? undefined} to={p.get('to') ?? undefined} now={now} onChange={(r) => set({ from: r.from ?? null, to: r.to ?? null })} />
        <CycleSelect value={p.get('cycle')} cycles={cards.data?.cycles ?? []} now={now} onChange={(value) => set({ cycle: value })} />
      </div>
      <div class="searchbar">
        <input class="search grow" placeholder="Buscar por descrição, categoria ou valor" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
        <button type="button" class={active.length > 0 ? 'icon-btn on filter-toggle' : 'icon-btn filter-toggle'} aria-label="Filtros" data-tip={active.length > 0 ? `Filtros (${active.length} ativos)` : 'Filtros'} onClick={() => setSheet(true)}>
          <FilterIcon />
          {active.length > 0 && <span class="icon-count">{active.length}</span>}
        </button>
        <button type="button" class={adding ? 'icon-btn on' : 'icon-btn'} aria-label="Nova transação" aria-pressed={adding} data-tip="Nova transação" onClick={() => setAdding(!adding)}>
          <PlusIcon />
        </button>
      </div>

      {active.length > 0 && (
        <div class="active">
          {active.map((a) => (
            <Chip key={a.label} class="on with-icon" onClick={a.remove}>
              {a.label}
              <XIcon />
            </Chip>
          ))}
          <Button variant="link" onClick={clearFilters}>Limpar tudo</Button>
        </div>
      )}

      <div class="tx-layout">
        <aside class="filter-side">{panel}</aside>
        <div class="tx-main">
          {error || (loading && !data) ? (
            <Loading error={error} />
          ) : data ? (
            <>
              {data.total === 0 && key === '' ? (
                <div class="empty">
                  Nenhuma transação ainda. Conecte o Meu Pluggy em <Go page="settings" params={{ tab: 'data' }}>Ajustes, aba Dados</Go>.
                </div>
              ) : (
              <>
              <div class="summary">
                <div>
                  <span class="muted tile-label">
                    Transações
                    {countNote(data.total, data.sums.count) && <Info tip={countNote(data.total, data.sums.count)!} label="Sobre a contagem" />}
                  </span>
                  <strong>{count(data.total)}</strong>
                </div>
                <div>
                  <span class="muted tile-label">
                    Entradas
                    {resultNote && <Info tip={`${resultNote} ${byBill ? BILL_TIP : INTERNAL_TIP}`} label="Sobre as entradas" />}
                  </span>
                  <strong class="good-text">{brl(sums.income, hidden)}</strong>
                </div>
                <div>
                  <span class="muted tile-label">
                    Saídas
                    {estimated && <Info tip={`${estimated} ${ESTIMATED_TIP}`} label="Sobre as parcelas estimadas" />}
                  </span>
                  <strong class="bad-text">{brl(sums.expense, hidden)}</strong>
                </div>
                <div>
                  <span class="muted tile-label">
                    Resultado do filtro
                    {resultNote && <Info tip={`${resultNote} ${byBill ? BILL_TIP : INTERNAL_TIP}`} label="Sobre o resultado" />}
                  </span>
                  <strong>{brl(sums.net, hidden)}</strong>
                </div>
              </div>
              <div class={picking ? 'list-head picking' : 'list-head'}>
              <div class="list-bar">
                <span class="muted">{rows.length < data.total ? `${count(rows.length)} de ${count(data.total)}` : count(data.total)} {plural(data.total, 'transação', 'transações')}</span>
                <span class="grow" />
                <Popover
                  menu
                  align="right"
                  class="icon-btn"
                  label="Ordenar"
                  tip={`Ordem: ${SORTS.find((s) => s.value === sortValue)?.label ?? ''}`}
                  trigger={
                    <Icon>
                      <path d="M7 4v16M3 16l4 4 4-4" />
                      <path d="M17 20V4M13 8l4-4 4 4" />
                    </Icon>
                  }
                >
                  {(close) => (
                    <div class="menu" role="menu" aria-label="Ordenar por">
                      {SORTS.map((s) => (
                        <button
                          key={s.value}
                          type="button"
                          role="menuitemradio"
                          aria-checked={sortValue === s.value}
                          class={sortValue === s.value ? 'menu-item on' : 'menu-item'}
                          onClick={() => {
                            set({ sort: s.value === 'date_desc' ? null : s.value });
                            close();
                          }}
                        >
                          {s.label}
                          <span class="menu-check">
                            <CheckIcon />
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </Popover>
                <button
                  type="button"
                  class={grouped ? 'icon-btn on' : 'icon-btn'}
                  aria-label="Agrupar por dia"
                  aria-pressed={grouped}
                  disabled={!byDate}
                  data-tip={byDate ? 'Agrupar por dia, com uma linha do tempo' : 'Disponível na ordem por data'}
                  onClick={() => { const next = !byDay; setByDay(next); localStorage.setItem(DAY_KEY, next ? '1' : '0'); }}
                >
                  <Icon>
                    <circle cx="6" cy="6" r="2" />
                    <circle cx="6" cy="18" r="2" />
                    <path d="M6 8v8M11 6h9M11 18h9" />
                  </Icon>
                </button>
                <button
                  type="button"
                  class={byCategory && byDate ? 'icon-btn on' : 'icon-btn'}
                  aria-label="Agrupar por categoria"
                  aria-pressed={byCategory && byDate}
                  disabled={!byDate}
                  data-tip={byDate ? 'Juntar as da mesma categoria no mesmo dia' : 'Disponível na ordem por data'}
                  onClick={() => { const next = !byCategory; setByCategory(next); localStorage.setItem(CATEGORY_KEY, next ? '1' : '0'); }}
                >
                  <Icon>
                    <rect x="4" y="4" width="16" height="6" rx="3" />
                    <rect x="4" y="14" width="16" height="6" rx="3" />
                  </Icon>
                </button>
                <button
                  type="button"
                  class={hideFees ? 'icon-btn on' : 'icon-btn'}
                  aria-label="Ocultar impostos e taxas"
                  aria-pressed={hideFees}
                  data-tip="Ocultar impostos e taxas da lista (os totais continuam contando)"
                  onClick={() => { const next = !hideFees; setHideFees(next); localStorage.setItem(FEES_KEY, next ? '1' : '0'); setPicked([]); }}
                >
                  <Icon>
                    <path d="M19 5L5 19" />
                    <circle cx="7" cy="7" r="2.5" />
                    <circle cx="17" cy="17" r="2.5" />
                  </Icon>
                </button>
                <button type="button" class={picking ? 'icon-btn on' : 'icon-btn'} aria-label="Selecionar" aria-pressed={picking} data-tip={SHORTCUTS} onClick={() => (picking ? leave() : setPicking(true))}>
                  <Icon>
                    <rect x="4" y="4" width="16" height="16" rx="3" />
                    <path d="M8 12l3 3 5-6" />
                  </Icon>
                </button>
              </div>
              {picking && bulkBar}
              {picking && note && (
                <div class="bulk-note" role="status">
                  <span>{note}</span>
                  <Button variant="link" aria-label="Fechar aviso" onClick={() => setNote(null)}>
                    <XIcon />
                  </Button>
                </div>
              )}
              </div>
              {/* A phone has no hover tips, so the names of the icon actions are written once under the bar. */}
              {picking && <p class="bulk-legend muted">Ações: categoria, status, fatura, ignorar, restaurar e mais.</p>}
              {data.items.length === 0 ? (
                <div class="empty">
                  Nenhuma transação com esses filtros. <Button variant="link" onClick={clearFilters}>Limpar filtros</Button>
                </div>
              ) : (
                <ul
                  class={`rows tall tx-list panel${picking ? ' picking' : ''}${grouped ? ' tx-grouped' : ''}`}
                  onKeyDown={onListKey}
                  onPointerOver={(e) => (hovered.current = (e.target as HTMLElement).closest<HTMLElement>('li.tx')?.dataset.id ?? null)}
                  onPointerLeave={() => (hovered.current = null)}
                >
                  {grouped
                    ? days.map((g, i) => (
                        <Fragment key={g.day}>
                          <li class="tx-day-head">
                            <span class="tx-dot" aria-hidden="true" />
                            <strong>{g.label}</strong>
                            <span class="grow" />
                            {/* The last day can be cut by the page of rows loaded so far, so its total waits for the rest. */}
                            {(i < days.length - 1 || rows.length >= data.total || done) && <span class={g.net > 0 ? 'tx-day-net good-text' : 'tx-day-net muted'} data-tip="O que o dia somou, sem as ignoradas e as estimadas">{signedBrl(g.net, hidden)}</span>}
                          </li>
                          {g.items.map((item) => renderEntry(item.entry))}
                        </Fragment>
                      ))
                    : entries.map((entry) => renderEntry(entry))}
                </ul>
              )}
              {rows.length < data.total && !done && (
                <div ref={setSentinel} class="sentinel muted">
                  {busy ? 'Carregando mais…' : ''}
                </div>
              )}
              </>
              )}
            </>
          ) : null}
        </div>
      </div>

      {sheet && (
        <Dialog kind="sheet" class="filter-sheet" label="Filtros" onClose={() => setSheet(false)}>
          <div class="row-head">
            <h2>Filtros</h2>
            <Button variant="primary" onClick={() => setSheet(false)}>
              Ver {data ? count(data.total) : ''} {data ? plural(data.total, 'resultado', 'resultados') : 'resultados'}
            </Button>
          </div>
          {panel}
        </Dialog>
      )}
    </div>
  );
}
