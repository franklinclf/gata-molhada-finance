import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api, setUnauthorizedHandler } from './api.ts';
import { Dashboard } from './Dashboard.tsx';
import { ConfirmHost, Dialog } from './Dialog.tsx';
import { TransactionDrawer } from './Drawer.tsx';
import { UndoHost } from './UndoNotice.tsx';
import { useStoredFlag } from './hooks.ts';
import { Login } from './Login.tsx';
import { AccountsPage } from './pages/accounts.tsx';
import { CardsPage } from './pages/cards.tsx';
import { Palette } from './Palette.tsx';
import { ChatPage } from './pages/chat.tsx';
import { AllocationPage } from './pages/allocation.tsx';
import { GoalsPage } from './pages/goals.tsx';
import { CalendarPage } from './pages/calendar.tsx';
import { BudgetsPage } from './pages/budgets.tsx';
import { SettingsPage } from './pages/settings.tsx';
import { SpendingPage } from './pages/spending.tsx';
import { NAV, PHONE_TAB_IDS, phoneMoreItems, useNavOrder } from './nav.ts';
import { TransactionsPage } from './pages/transactions.tsx';
import { LayoutPanel } from './LayoutPanel.tsx';
import { hrefFor, useRoute } from './router.ts';
import { useRefresh } from './refresh.ts';
import { DotsIcon, EyeIcon, EyeOffIcon, LogOutIcon, RefreshIcon } from './icons.tsx';
import { offerUndo } from './undo.ts';
import { Loading } from './ui.tsx';

type Phase = 'checking' | 'out' | 'in';

/** The glyph of each section of the bottom bar of a phone. */
const TAB_GLYPH: Record<string, string> = { '': '▦', transactions: '☰', spending: '◔', cards: '▭' };

const NAV_GAP = 4;

/** How many of the top bar links fit in the bar's width. When all fit, no "Mais" button is needed. */
function useFittingCount(total: number, order: string, shown: boolean) {
  const bar = useRef<HTMLElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(total);
  useLayoutEffect(() => {
    const header = bar.current?.parentElement;
    if (!header) return;
    const measure = () => {
      if (!bar.current || !probe.current) return;
      // The room is what the bar has left once the brand and the page actions take theirs.
      const style = getComputedStyle(header);
      const gap = parseFloat(style.columnGap) || 0;
      const others = ([...header.children] as HTMLElement[]).filter((child) => child !== bar.current);
      const available = header.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - others.reduce((sum, child) => sum + child.offsetWidth + gap, 0);
      const kids = [...probe.current.children] as HTMLElement[];
      const more = kids.pop()?.offsetWidth ?? 0;
      const widths = kids.map((k) => k.offsetWidth);
      const all = widths.reduce((s, w) => s + w + NAV_GAP, 0) - NAV_GAP;
      if (all <= available) return setFit(total);
      let used = more;
      let count = 0;
      for (const w of widths) {
        if (used + NAV_GAP + w > available) break;
        used += NAV_GAP + w;
        count++;
      }
      setFit(count);
    };
    measure();
    // Every child of the bar is watched, so a change in the page actions measures again.
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    for (const child of header.children) observer.observe(child);
    return () => observer.disconnect();
    // `shown`: the bar does not exist while the login is checked, so it is measured again once it appears.
  }, [total, order, shown]);
  return { bar, probe, fit };
}

export function App() {
  const [phase, setPhase] = useState<Phase>('checking');
  // Values start hidden on a device that never chose, so opening the app in public shows nothing by accident.
  const [hidden, setHidden] = useStoredFlag('gmf.hidden', true);
  const refresh = useRefresh();
  const [now, setNow] = useState(() => new Date());
  const [more, setMore] = useState(false);
  const [menu, setMenu] = useState(false);
  const [tools, setTools] = useState(false);
  // On the phone the sheet opens the customize panel on request, so "Mais" alone does not put the dashboard in edit mode.
  const [custom, setCustom] = useState(false);
  const toolsButton = useRef<HTMLButtonElement>(null);
  const route = useRoute();
  const nav = useNavOrder();
  const section = route.page === 'cashflow' || route.page === 'networth' ? 'accounts' : route.page === 'status' ? 'settings' : route.page;
  // "Mais" names the page open behind it, so it is clear where you are; the probe measures it with the longest name.
  const hiddenNow = (fit: number) => nav.items.slice(fit).find(([id]) => id === section);
  const longest = nav.items.reduce((a, [, label]) => (label.length > a.length ? label : a), '');
  const { bar, probe, fit } = useFittingCount(NAV.length, `${nav.ids.join()}|${longest}`, phase === 'in');
  const [dragging, setDragging] = useState<string | null>(null);
  // Cash flow and net worth are views of the accounts page.
  const link = (id: string, label: string, onClick?: () => void) => (
    <a
      key={id}
      class={`${section === id ? 'navlink on' : 'navlink'}${dragging === id ? ' dragging' : ''}`}
      href={hrefFor(id)}
      draggable
      onDragStart={() => setDragging(id)}
      onDragEnd={() => setDragging(null)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (dragging) nav.move(dragging, id);
        setDragging(null);
      }}
      onClick={onClick}
    >
      {label}
    </a>
  );

  useEffect(() => {
    setUnauthorizedHandler(() => setPhase('out'));
    api.session().then(() => setPhase('in')).catch(() => setPhase('out'));
  }, []);

  // The top bar menu closes on a click anywhere else or on Escape.
  useEffect(() => {
    if (!menu && !tools) return;
    const close = () => {
      setMenu(false);
      setTools(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (tools) toolsButton.current?.focus();
      close();
    };
    document.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu, tools]);

  // Keeps the "há N min" labels current.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  if (phase === 'checking') return <div class="page"><Loading /></div>;
  if (phase === 'out') return <Login onDone={() => setPhase('in')} />;

  const tx = route.params.get('tx');
  const onDashboard = route.page === '' || route.page === 'dashboard' || route.page === 'investments';
  const moreItems = phoneMoreItems(nav.items);
  const inMore = moreItems.some(([id]) => id === section);
  let page;
  switch (route.page) {
    case 'transactions':
      page = <TransactionsPage route={route} now={now} hidden={hidden} />;
      break;
    case 'spending':
      page = <SpendingPage route={route} now={now} hidden={hidden} />;
      break;
    case 'cards':
      page = <CardsPage route={route} now={now} hidden={hidden} />;
      break;
    case 'budgets':
      page = <BudgetsPage route={route} now={now} hidden={hidden} />;
      break;
    case 'chat':
      page = <ChatPage route={route} hidden={hidden} />;
      break;
    case 'goals':
      page = <GoalsPage now={now} hidden={hidden} />;
      break;
    case 'calendar':
      page = <CalendarPage route={route} now={now} hidden={hidden} />;
      break;
    case 'networth':
      page = <AccountsPage route={route} now={now} hidden={hidden} view="networth" />;
      break;
    case 'accounts':
      page = <AccountsPage route={route} now={now} hidden={hidden} />;
      break;
    case 'allocation':
      page = <AllocationPage now={now} hidden={hidden} />;
      break;
    case 'investments':
      page = <Dashboard key="investments" page="investments" hidden={hidden} now={now} editing={tools || (more && custom)} />;
      break;
    case 'cashflow':
      page = <AccountsPage route={route} now={now} hidden={hidden} view="cashflow" />;
      break;
    case 'status':
      // Sources and checks now live in Settings, Data.
      page = <SettingsPage route={{ page: 'settings', params: new URLSearchParams({ tab: 'data' }) }} hidden={hidden} now={now} />;
      break;
    case 'settings':
      page = <SettingsPage route={route} hidden={hidden} now={now} />;
      break;
    case '':
    case 'dashboard':
      page = <Dashboard key="dashboard" hidden={hidden} now={now} editing={tools || (more && custom)} />;
      break;
    default:
      page = (
        <div class="page-body">
          <h1 class="page-title">Página não encontrada</h1>
          <p class="muted">O endereço #/{route.page} não existe.</p>
        </div>
      );
  }

  return (
    <>
      <header class="topbar">
        <h1>
          <a class="brand" href={hrefFor('')}>Gata Molhada</a>
        </h1>
        <nav aria-label="Seções" ref={bar}>
          {nav.items.slice(0, fit).map(([id, label]) => link(id, label))}
          {fit < NAV.length && (
            <div class="nav-more">
              <button class={nav.items.slice(fit).some(([id]) => id === section) ? 'navlink on' : 'navlink'} aria-expanded={menu} onClick={(e) => { e.stopPropagation(); setMenu(!menu); }}>
                Mais{hiddenNow(fit) ? ` · ${hiddenNow(fit)![1]}` : ''} ▾
              </button>
              {menu && (
                <div class="nav-menu">
                  {nav.items.slice(fit).map(([id, label]) => link(id, label, () => setMenu(false)))}
                  {nav.custom && (
                    <button
                      class="navlink"
                      onClick={() => {
                        const before = nav.ids;
                        nav.reset();
                        offerUndo({ message: 'O menu voltou à ordem original.', undo: () => nav.set(before) });
                      }}
                    >
                      Ordem original
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          <div class="nav-probe" ref={probe} aria-hidden="true">
            {nav.items.map(([id, label]) => (
              <span key={id} class="navlink">{label}</span>
            ))}
            <span class="navlink">Mais · {longest} ▾</span>
          </div>
        </nav>
        <div class="topbar-actions">
          <div class="nav-more tools-menu">
            <button ref={toolsButton} class="icon icon-btn" aria-label="Personalizar e mais" data-tip="Personalizar e mais" aria-haspopup="dialog" aria-expanded={tools} onClick={(e) => { e.stopPropagation(); setTools(!tools); setMenu(false); }}>
              <DotsIcon />
            </button>
            {tools && (
              <div class="nav-menu right tools-panel" role="dialog" aria-label="Personalizar painel" onClick={(e) => e.stopPropagation()}>
                <LayoutPanel onDashboard={onDashboard} onClose={() => setTools(false)} />
              </div>
            )}
          </div>
          <button
            class={`icon icon-btn refresh-btn${refresh.busy ? ' spinning' : ''}${refresh.stale ? ' stale' : ''}`}
            aria-label={refresh.stale ? 'Há uma versão nova: recarregar' : 'Atualizar os dados e as fontes'}
            data-tip={refresh.stale ? 'Há uma versão nova: recarregar' : 'Atualizar os dados e as fontes'}
            disabled={refresh.busy}
            onClick={refresh.run}
          >
            <RefreshIcon />
          </button>
          <button class="icon icon-btn" onClick={() => setHidden(!hidden)} aria-pressed={hidden} aria-label={hidden ? 'Mostrar valores' : 'Ocultar valores'} data-tip={hidden ? 'Mostrar valores' : 'Ocultar valores'}>
            {hidden ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
          </button>
          <button
            class="icon icon-btn"
            aria-label="Sair"
            data-tip="Sair"
            onClick={() => {
              void api.logout().finally(() => setPhase('out'));
            }}
          >
            <LogOutIcon />
          </button>
        </div>
      </header>
      <main class="main">{page}</main>
      <Palette hidden={hidden} />
      <nav class="tabbar" aria-label="Seções">
        {NAV.filter(([id]) => PHONE_TAB_IDS.includes(id)).map(([id, label]) => (
          <a key={id} class={route.page === id && !more ? 'tab-item on' : 'tab-item'} href={hrefFor(id)} onClick={() => setMore(false)}>
            <span aria-hidden="true">{TAB_GLYPH[id]}</span>
            {label}
          </a>
        ))}
        <button class={more || inMore ? 'tab-item on' : 'tab-item'} onClick={() => setMore(!more)} aria-expanded={more}>
          <span aria-hidden="true">⋯</span>
          Mais
        </button>
      </nav>
      {more && (
        <Dialog kind="sheet" label="Mais seções" onClose={() => { setMore(false); setCustom(false); }}>
          {moreItems.map(([id, label]) => (
            <a key={id} class="sheet-item" href={hrefFor(id)} onClick={() => setMore(false)}>
              {label} <span aria-hidden="true">›</span>
            </a>
          ))}
          <button class="sheet-item" aria-expanded={custom} onClick={() => setCustom(!custom)}>
            Personalizar painel <span aria-hidden="true">{custom ? '▾' : '›'}</span>
          </button>
          {custom && <LayoutPanel onDashboard={onDashboard} onClose={() => { setMore(false); setCustom(false); }} focus={false} />}
          <button class="sheet-item" onClick={() => setHidden(!hidden)}>
            {hidden ? 'Mostrar valores' : 'Ocultar valores'}
          </button>
          <button
            class="sheet-item"
            onClick={() => {
              setMore(false);
              void api.logout().finally(() => setPhase('out'));
            }}
          >
            Sair
          </button>
        </Dialog>
      )}
      {tx && <TransactionDrawer key={tx} id={tx} hidden={hidden} />}
      <ConfirmHost />
      <UndoHost />
    </>
  );
}
