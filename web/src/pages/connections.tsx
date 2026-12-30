import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Badge, Button, Panel } from '../ds.tsx';
import { Select } from '../Select.tsx';
import { askConfirm } from '../confirm.ts';
import { offerUndo } from '../undo.ts';
import { ApiError, api } from '../api.ts';
import { CheckIcon, IconButton, PauseIcon, PencilIcon, PlayIcon, RefreshIcon, TrashIcon, XIcon } from '../icons.tsx';
import { Info } from '../Info.tsx';
import { invalidateData } from '../invalidate.ts';
import { ago } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { Loading } from '../ui.tsx';
import type { ConnectionsView, FreshnessView, SourceState } from '../api.ts';
import { busy, connectionState } from '../source-status.ts';

type Source = 'pluggy' | 'auvp';
const SOURCE_NAME: Record<Source, string> = { pluggy: 'Pluggy', auvp: 'AUVP' };
const ID_SHAPE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const INFO = 'Cada quadro é uma conexão que o app lê, agrupada pelo banco. O nome é o do banco; use o mesmo nome no Pluggy e no AUVP para o cartão e a conta casarem entre as fontes.\nMudanças valem na próxima leitura, sem reiniciar. Pausar uma conexão do Pluggy para de ler os dados dela sem apagar o que já foi lido. Remover só tira a conexão da lista.\nOs botões Contas, Cartões, Investimentos e Empréstimos dizem o que o app usa de cada conexão: o destacado é usado, o apagado fica de fora.\n"Verificar o AUVP" pede ao app que liste de novo as conexões que o AUVP tem e leia as que já entram aqui; não pede ao AUVP que atualize os bancos (isso é "Atualizar agora").';

type Conn = ConnectionsView['connections'][number];
type Read = FreshnessView['sources'][number];
interface Group { key: string; name: string; items: Conn[] }

/** One group per institution, so the same bank read by two sources shows once. */
function groups(connections: Conn[]): Group[] {
  const out = new Map<string, Group>();
  for (const c of connections) {
    const found = out.get(c.institutionKey) ?? { key: c.institutionKey, name: c.label, items: [] };
    found.items.push(c);
    out.set(c.institutionKey, found);
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

/** Last-read rows no connection answers for (a removed connection leaves its row until the next prune). */
function orphans(connections: Conn[], reads: Read[]): Read[] {
  return reads.filter((r) => !connections.some((c) => c.sourceId === r.sourceId && c.label === r.institution));
}

const PRODUCT_LIST = [['accounts', 'Contas'], ['cards', 'Cartões'], ['investments', 'Investimentos'], ['loans', 'Empréstimos']] as const;

const KIND_NAME: Record<string, string> = { checking: 'Conta corrente', savings: 'Poupança', credit_card: 'Cartão' };

/** What a connection brought: the three kinds side by side, each a list that opens on demand. */
function Products({ c }: { c: Conn }) {
  const { accounts, positions, loans } = c.products;
  if (accounts.length + positions.length + loans.length === 0) return null;
  const repeated = positions.filter((p) => !p.shown).length;
  return (
    <div class="conn-products">
      {accounts.length > 0 && (
        <details>
          <summary>{accounts.length} {accounts.length === 1 ? 'conta ou cartão' : 'contas e cartões'}</summary>
          <ul class="plain">
            {accounts.map((a, i) => (
              <li key={i}>{a.name} <span class="muted fine">{KIND_NAME[a.kind] ?? a.kind}{a.last4 ? ` final ${a.last4}` : ''}</span></li>
            ))}
          </ul>
        </details>
      )}
      {positions.length > 0 && (
        <details>
          <summary>{positions.length} {positions.length === 1 ? 'posição' : 'posições'}{repeated > 0 && <span class="muted fine"> ({repeated} repetidas)</span>}</summary>
          <ul class="plain">
            {positions.map((p, i) => (
              <li key={i} class={p.shown ? '' : 'muted'}>{p.code ? `${p.code} · ` : ''}{p.name}{!p.shown && <span class="small"> (outra conexão da mesma conta vale no lugar)</span>}</li>
            ))}
          </ul>
        </details>
      )}
      {loans.length > 0 && (
        <details>
          <summary>{loans.length} {loans.length === 1 ? 'empréstimo' : 'empréstimos'}</summary>
          <ul class="plain">
            {loans.map((l, i) => (
              <li key={i}>{l.name}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** What to tell the owner when a write is refused. Changing the connections needs a recent sign-in. */
export function explain(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) return 'Essa conexão já existe, ou o limite de conexões foi atingido.';
  return error instanceof Error ? error.message : 'Não foi possível concluir.';
}

/** A name and an Adicionar button for one new item. Used by the card, by the unnamed AUVP items and by the "new connection" alert. */
export function AddItem({ source, itemId, suggestion = '', onDone }: { source: Source; itemId: string; suggestion?: string; onDone: () => void }) {
  const [label, setLabel] = useState(suggestion);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = () => {
    if (label.trim() === '') return setError('Dê um nome ao banco.');
    setBusy(true);
    setError(null);
    api.addConnection(source, itemId, label.trim()).then(() => {
      invalidateData();
      onDone();
    }).catch((e) => setError(explain(e))).finally(() => setBusy(false));
  };
  return (
    <>
      <form class="recat" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input aria-label="Nome do banco" placeholder="Nome do banco (o mesmo do outro lado)" value={label} maxLength={60} onInput={(e) => setLabel((e.currentTarget as HTMLInputElement).value)} />
        <Button type="submit" size="sm" variant="primary" disabled={busy}>Adicionar</Button>
      </form>
      {error && <div class="note bad-text" role="alert">{error}</div>}
    </>
  );
}

/** How each source is doing, asked often while one is being read. `onSettled` runs when a read or a refresh that was followed ends. */
export function useSourceStatus(onSettled: () => void): { states: SourceState[]; reload: () => void } {
  const [fast, setFast] = useState(false);
  const status = useLoad(() => api.sourceStatus(), [], fast ? 3_000 : 30_000);
  const states = status.data?.sources ?? [];
  const working = busy(states);
  const was = useRef(false);
  useEffect(() => {
    setFast(working);
    if (was.current && !working) onSettled();
    was.current = working;
  }, [working]);
  return { states, reload: status.reload };
}

/** What the tile shows about the last read of its bank, drawn by the page that follows the refreshes. */
export interface ReadParts {
  /** State and times, for the line under the name. */
  text: ComponentChildren;
  /** Icon buttons for the head of the tile. */
  actions: ComponentChildren;
  /** Anything that needs a line of its own (a form). */
  extra?: ComponentChildren;
}

/**
 * `reads` are the last-read rows of the sources; each connection shows the one with its source and name, and `readParts` draws it.
 * `actions` and `footer` sit in the head and at the end of the card.
 */
export function ConnectionsCard({ reads = [], states, onAsked, readParts, info, actions, footer }: { states: SourceState[]; /** A read was asked, so the states changed. */ onAsked: () => void; reads?: Read[]; readParts?: (read: Read) => ReadParts; info?: string; actions?: ComponentChildren; footer?: ComponentChildren }) {
  const list = useLoad(() => api.connections(), []);
  const [editingGroup, setEditingGroup] = useState<{ key: string; text: string } | null>(null);
  const [adding, setAdding] = useState<{ source: Source; itemId: string } | null>(null);
  const [draft, setDraft] = useState<{ source: Source; itemId: string }>({ source: 'pluggy', itemId: '' });
  const [message, setMessage] = useState<string | null>(null);
  // Only while the request itself is on its way: what follows is the state the server reports.
  const [asking, setAsking] = useState(false);
  const auvp = states.find((x) => x.source === 'auvp');
  const checking = asking || auvp?.running === true;
  const run = async (work: () => Promise<unknown>) => {
    setMessage(null);
    try {
      await work();
      invalidateData();
      list.reload();
    } catch (e) {
      setMessage(explain(e));
    }
  };
  /** Asks the app to list the AUVP connections again and read them. Each connection then shows how it went. */
  const checkAuvp = async () => {
    setAsking(true);
    setMessage(null);
    try {
      await api.checkSource('auvp');
      onAsked();
    } catch (e) {
      setMessage(e instanceof ApiError && e.status === 429 ? 'O pedido anterior foi há pouco. Espere meio minuto.' : `Não foi possível pedir a leitura: ${explain(e)}`);
    } finally {
      setAsking(false);
    }
  };
  /** Turns one product of a connection on or off. Turning off removes what the app saved of it, so it asks first. */
  const toggleProduct = (c: Conn, product: (typeof PRODUCT_LIST)[number][0]) => {
    const next = { ...c.use, [product]: !c.use[product] };
    const save = () => void run(() => api.setConnectionProducts(c.sourceId, c.itemId, PRODUCT_LIST.filter(([k]) => next[k]).map(([k]) => k)));
    if (!c.use[product]) return save();
    const name = PRODUCT_LIST.find(([k]) => k === product)![1].toLowerCase();
    void askConfirm({ message: `Deixar de usar ${name} desta conexão do ${SOURCE_NAME[c.sourceId]} exclui o que o app guardou disso nela.`, action: 'Excluir', danger: true }).then((ok) => { if (ok) save(); });
  };
  const keyOf = (c: { sourceId: Source; itemId: string }) => `${c.sourceId}|${c.itemId}`;
  // Removing only takes the connection off the list (what was read stays), so it can be put back, with its pause and its choices.
  const remove = async (c: Conn, group: string) => {
    let removed = false;
    await run(async () => {
      await api.removeConnection(c.sourceId, c.itemId);
      removed = true;
    });
    if (!removed) return;
    offerUndo({
      message: `Conexão ${SOURCE_NAME[c.sourceId]} de ${group} removida.`,
      undo: async () => {
        await api.addConnection(c.sourceId, c.itemId, c.label);
        if (!c.enabled) await api.changeConnection(c.sourceId, c.itemId, { enabled: false });
        const used = PRODUCT_LIST.filter(([k]) => c.use[k]).map(([k]) => k);
        if (used.length < PRODUCT_LIST.length) await api.setConnectionProducts(c.sourceId, c.itemId, used);
        list.reload();
      },
    });
  };
  const renameAll = async (g: Group, text: string) => {
    for (const c of g.items.filter((x) => x.saved)) await api.changeConnection(c.sourceId, c.itemId, { label: text.trim() });
  };
  const readOf = (c: Conn): Read | undefined => reads.find((r) => r.sourceId === c.sourceId && r.institution === c.label);
  const idOk = ID_SHAPE.test(draft.itemId.trim());
  const counts = (c: Conn): Record<(typeof PRODUCT_LIST)[number][0], number> => ({ accounts: c.products.accounts.filter((a) => a.kind !== 'credit_card').length, cards: c.products.accounts.filter((a) => a.kind === 'credit_card').length, investments: c.products.positions.length, loans: c.products.loans.length });
  return (
    <Panel
      class="connections-card"
      title="Conexões"
      actions={
        <div class="actions">
          <Info label="Sobre as conexões" tip={info ? `${INFO}\n${info}` : INFO} />
          <Button size="sm" disabled={checking} data-tip="Lista de novo as conexões que o AUVP tem e lê as que já entram aqui. Não pede ao AUVP que atualize os bancos." onClick={() => void checkAuvp()}>
            <RefreshIcon />{checking ? 'Sincronizando…' : 'Sincronizar AUVP'}
          </Button>
          {actions}
        </div>
      }
    >
      {message && <div class="note" role="status">{message}</div>}
      {!list.data ? (
        <Loading error={list.error} />
      ) : (
        <>
          {list.data.connections.length === 0 && <div class="muted">Nenhuma conexão cadastrada.</div>}
          <div class="conn-groups">
            {groups(list.data.connections).map((g) => (
              <div key={g.key} class="conn-group">
                <div class="conn-group-head">
                  {editingGroup?.key === g.key ? (
                    <form class="recat" onSubmit={(e) => { e.preventDefault(); void run(async () => { await renameAll(g, editingGroup.text); setEditingGroup(null); }); }}>
                      <input aria-label={`Nome de ${g.name}`} value={editingGroup.text} maxLength={60} onInput={(e) => setEditingGroup({ key: g.key, text: (e.currentTarget as HTMLInputElement).value })} />
                      <IconButton label="Salvar o nome" onClick={() => void run(async () => { await renameAll(g, editingGroup.text); setEditingGroup(null); })}><CheckIcon /></IconButton>
                      <IconButton label="Cancelar" onClick={() => setEditingGroup(null)}><XIcon /></IconButton>
                    </form>
                  ) : (
                    <>
                      <h3>{g.name}</h3>
                      {g.items.some((x) => x.saved) && <IconButton label={`Renomear ${g.name}`} onClick={() => setEditingGroup({ key: g.key, text: g.name })}><PencilIcon /></IconButton>}
                    </>
                  )}
                </div>
                <div class="conn-tiles">
                  {g.items.map((c) => {
                    const read = readOf(c);
                    const parts = read && readParts ? readParts(read) : null;
                    const n = counts(c);
                    const total = c.products.accounts.length + c.products.positions.length + c.products.loans.length;
                    const state = c.enabled ? connectionState(states.find((x) => x.source === c.sourceId), c.itemId, c.label, new Date()) : null;
                    return (
                      <article key={keyOf(c)} class={c.saved ? 'conn-tile' : 'conn-tile unsaved'}>
                        <header class="conn-tile-head">
                          <div class="conn-title">
                            <div class="conn-line">
                              <Badge class={`src-${c.sourceId}`}>{SOURCE_NAME[c.sourceId]}</Badge>
                              {!c.saved && c.name && <strong>{c.name}</strong>}
                              <span class="muted fine" data-tip={c.itemId}>id {c.itemId.slice(0, 8)}</span>
                              <span class="muted fine conn-read">{parts ? parts.text : c.lastReadAt ? `Visto ${ago(c.lastReadAt, new Date())}` : 'Nada lido ainda'}</span>
                              {!c.saved && <Badge tone="warn" tip="O AUVP lista esta conexão e o app já lê os dados dela, mas o nome é um palpite. Salve o nome para ela casar com a do outro lado.">sem nome salvo</Badge>}
                              {c.sourceId === 'pluggy' && !c.enabled && <Badge tone="warn">pausada</Badge>}
                              {c.listed === false && <Badge tone="bad" tip="O AUVP não lista mais esta conexão na última leitura. Se você a encerrou lá, pode removê-la daqui.">não existe mais no AUVP</Badge>}
                              {total > 0 && c.products.positions.length > 0 && c.products.positions.every((p) => !p.shown) && <Badge tone="warn" tip="Outra conexão da mesma conta traz as mesmas posições, mais recentes. As daqui não entram no total de Investimentos.">repetida</Badge>}
                            </div>
                          </div>
                          <div class="conn-actions">
                            {parts?.actions}
                            {c.saved && c.sourceId === 'pluggy' && (
                              <IconButton label={c.enabled ? 'Pausar a leitura' : 'Voltar a ler'} onClick={() => void run(() => api.changeConnection(c.sourceId, c.itemId, { enabled: !c.enabled }))}>
                                {c.enabled ? <PauseIcon /> : <PlayIcon />}
                              </IconButton>
                            )}
                            {c.saved && c.listed === false && <IconButton label="Remover daqui" onClick={() => void remove(c, g.name)}><XIcon /></IconButton>}
                            {c.saved && <IconButton label="Remover a conexão" onClick={() => void remove(c, g.name)}><TrashIcon /></IconButton>}
                          </div>
                        </header>
                        {state && (
                          <div class="conn-state" role="status">
                            <Badge tone={state.tone}>{state.label}</Badge>
                            {state.message && <span class={state.tone === 'bad' ? 'small bad-text' : 'small muted'}>{state.message}</span>}
                          </div>
                        )}
                        {!c.saved && <AddItem source={c.sourceId} itemId={c.itemId} suggestion={c.label} onDone={list.reload} />}
                        {parts?.extra}
                        <div class="conn-use" role="group" aria-label="O que usar desta conexão">
                          {PRODUCT_LIST.map(([key, name]) => (
                            <button key={key} type="button" class={c.use[key] ? 'use-chip on' : 'use-chip'} aria-pressed={c.use[key]} data-tip={c.use[key] ? `${name}: usado pelo app. Toque para deixar de fora.` : `${name}: deixado de fora. Toque para usar.`} onClick={() => toggleProduct(c, key)}>
                              {name}{n[key] > 0 && <b>{n[key]}</b>}
                            </button>
                          ))}
                        </div>
                        <Products c={c} />
                      </article>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          {readParts && orphans(list.data.connections, reads).length > 0 && (
            <div class="conn-group conn-add">
              <div class="conn-group-head"><h3>Leituras sem conexão salva</h3></div>
              <div class="conn-tiles">
                {orphans(list.data.connections, reads).map((r) => {
                  const parts = readParts(r);
                  return (
                    <article key={`${r.sourceId}${r.institution}`} class="conn-tile">
                      <header class="conn-tile-head">
                        <div class="conn-title">
                          <div class="conn-line"><Badge class={`src-${r.sourceId}`}>{SOURCE_NAME[r.sourceId as Source] ?? r.sourceId}</Badge><strong>{r.institution}</strong><span class="muted fine conn-read">{parts.text}</span></div>
                        </div>
                        <div class="conn-actions">{parts.actions}</div>
                      </header>
                      {parts.extra}
                    </article>
                  );
                })}
              </div>
            </div>
          )}
          <div class="conn-group conn-add">
            <div class="conn-group-head"><h3>Adicionar conexão</h3></div>
            <form class="recat" onSubmit={(e) => { e.preventDefault(); if (idOk) setAdding({ source: draft.source, itemId: draft.itemId.trim().toLowerCase() }); }}>
              <Select ariaLabel="Fonte" value={draft.source} onChange={(source) => setDraft({ ...draft, source: source as Source })} options={[{ value: 'pluggy', label: 'Pluggy' }, { value: 'auvp', label: 'AUVP' }]} />
              <input aria-label="Id do item" placeholder="Id do item (UUID)" value={draft.itemId} onInput={(e) => { setAdding(null); setDraft({ ...draft, itemId: (e.currentTarget as HTMLInputElement).value }); }} />
              <Button type="submit" size="sm" disabled={!idOk}>Continuar</Button>
            </form>
            {adding && <AddItem source={adding.source} itemId={adding.itemId} onDone={() => { setAdding(null); setDraft({ ...draft, itemId: '' }); list.reload(); }} />}
          </div>
        </>
      )}
      {footer}
    </Panel>
  );
}
