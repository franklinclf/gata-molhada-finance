import { useEffect, useRef, useState } from 'preact/hooks';
import { api, setUnauthorizedHandler } from './api.ts';
import { Dashboard } from './Dashboard.tsx';
import { ConfirmHost, Dialog } from './Dialog.tsx';
import { TransactionDrawer } from './Drawer.tsx';
import { UndoHost } from './UndoNotice.tsx';
import { useStoredFlag, useMedia } from './hooks.ts';
import { Login } from './Login.tsx';
import { AccountsPage } from './pages/accounts.tsx';
import { CardsPage } from './pages/cards.tsx';
import { Palette } from './Palette.tsx';
import { ChatPage } from './pages/chat.tsx';
import { AllocationPage } from './pages/allocation.tsx';
import { GoalsPage } from './pages/goals.tsx';
import { CalendarPage } from './pages/calendar.tsx';
import { TaxesPage } from './pages/taxes.tsx';
import { BudgetsPage } from './pages/budgets.tsx';
import { SettingsPage } from './pages/settings.tsx';
import { SpendingPage } from './pages/spending.tsx';
import { NAV, PHONE_TAB_IDS, phoneMoreItems, useNavOrder } from './nav.ts';
import { TransactionsPage } from './pages/transactions.tsx';
import { LayoutPanel } from './LayoutPanel.tsx';
import { hrefFor, useRoute } from './router.ts';
import { useRefresh } from './refresh.ts';
import { SideNav } from './SideNav.tsx';
import { DotsIcon, EyeIcon, EyeOffIcon, LogOutIcon, RefreshIcon, SideBarIcon } from './icons.tsx';
import { Loading } from './ui.tsx';

type Phase = 'checking' | 'out' | 'in';

/** The glyph of each section of the bottom bar of a phone. */
const TAB_GLYPH: Record<string, string> = { '': '▦', transactions: '☰', spending: '◔', cards: '▭' };

export function App() {
  const [phase, setPhase] = useState<Phase>('checking');
  // Values start hidden on a device that never chose, so opening the app in public shows nothing by accident.
  const [hidden, setHidden] = useStoredFlag('gmf.hidden', true);
  const refresh = useRefresh();
  const [now, setNow] = useState(() => new Date());
  const [more, setMore] = useState(false);
  const [tools, setTools] = useState(false);
  // On the phone the sheet opens the customize panel on request, so "Mais" alone does not put the dashboard in edit mode.
  const [custom, setCustom] = useState(false);
  const toolsButton = useRef<HTMLButtonElement>(null);
  const route = useRoute();
  const nav = useNavOrder();
  const section = route.page === 'cashflow' || route.page === 'networth' ? 'accounts' : route.page === 'status' ? 'settings' : route.page;
  // The grids of widgets want the whole width, and a narrow window has no room for a column: there the side menu starts closed and
  // opens over the page until another page is chosen. Elsewhere it stays as the owner left it.
  const narrow = useMedia('(max-width: 1023px)');
  const wide = section === '' || section === 'dashboard' || section === 'investments';
  const [pinned, setPinned] = useStoredFlag('gmf.side-open', true);
  const [peek, setPeek] = useState(false);
  useEffect(() => setPeek(false), [route.page]);
  // The pointer at the left edge of the window shows the folded menu until it leaves it.
  const [hover, setHover] = useState(false);
  const floating = wide || narrow;
  const docked = !floating && pinned;
  const sideOpen = docked || (floating && peek) || hover;
  const toggleSide = () => {
    setHover(false);
    if (floating) setPeek(!sideOpen);
    else setPinned(!docked);
  };
  useEffect(() => {
    setUnauthorizedHandler(() => setPhase('out'));
    api.session().then(() => setPhase('in')).catch(() => setPhase('out'));
  }, []);

  // The tools panel closes on a click anywhere else or on Escape.
  useEffect(() => {
    if (!tools) return;
    const close = () => {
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
  }, [tools]);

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
    case 'taxes':
      page = <TaxesPage route={route} now={now} hidden={hidden} />;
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
      {!sideOpen && <div class="side-edge" aria-hidden="true" onMouseEnter={() => setHover(true)} />}
      <header class={`topbar${sideOpen ? '' : ' closed'}${docked ? '' : ' over'}`} onMouseLeave={() => setHover(false)}>
        <h1>
          <a class="brand" href={hrefFor('')}>Gata Molhada</a>
        </h1>
        <SideNav nav={nav} section={section} route={route} />
        <div class="topbar-actions">
          <button class="icon icon-btn side-toggle" aria-label={sideOpen ? 'Recolher o menu' : 'Abrir o menu'} data-tip={sideOpen ? 'Recolher o menu' : 'Abrir o menu'} aria-expanded={sideOpen} onClick={toggleSide}>
            <SideBarIcon />
          </button>
          <div class="nav-more tools-menu">
            <button ref={toolsButton} class="icon icon-btn" aria-label="Personalizar e mais" data-tip="Personalizar e mais" aria-haspopup="dialog" aria-expanded={tools} onClick={(e) => { e.stopPropagation(); setTools(!tools); }}>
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
      <main class={wide ? 'main wide' : 'main'}>{page}</main>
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
