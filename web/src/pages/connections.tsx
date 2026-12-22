import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { Button } from '../ds.tsx';
import { ApiError, api } from '../api.ts';
import { CheckIcon, IconButton, PencilIcon, TrashIcon, XIcon } from '../icons.tsx';
import { Info } from '../Info.tsx';
import { invalidateData } from '../invalidate.ts';
import { ago } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { Loading } from '../ui.tsx';
import type { ConnectionsView, FreshnessView } from '../api.ts';

type Source = 'pluggy' | 'auvp';
const SOURCE_NAME: Record<Source, string> = { pluggy: 'Pluggy', auvp: 'AUVP' };
const ID_SHAPE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const INFO = 'Cada quadro é uma conexão que o app lê, agrupada pelo banco. O nome é o do banco; use o mesmo nome no Pluggy e no AUVP para o cartão e a conta casarem entre as fontes.\nMudanças valem na próxima leitura, sem reiniciar. Pausar uma conexão do Pluggy para de ler os dados dela sem apagar o que já foi lido. Remover só tira a conexão da lista.\n"Verificar o AUVP" pede ao app que liste de novo as conexões que o AUVP tem e leia as que já entram aqui; não pede ao AUVP que atualize os bancos (isso é "Atualizar agora").';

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
  if (accounts.length + positions.length + loans.length === 0) return <div class="muted small">Nada lido desta conexão ainda.</div>;
  const repeated = positions.filter((p) => !p.shown).length;
  return (
    <div class="conn-products">
      {accounts.length > 0 && (
        <details>
          <summary>{accounts.length} {accounts.length === 1 ? 'conta ou cartão' : 'contas e cartões'}</summary>
          <ul class="plain">
            {accounts.map((a, i) => (
              <li key={i}>{a.name} <span class="muted small">{KIND_NAME[a.kind] ?? a.kind}{a.last4 ? ` final ${a.last4}` : ''}</span></li>
            ))}
          </ul>
        </details>
      )}
      {positions.length > 0 && (
        <details>
          <summary>{positions.length} {positions.length === 1 ? 'posição' : 'posições'}{repeated > 0 && <span class="muted small"> ({repeated} repetidas)</span>}</summary>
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
  if (error instanceof ApiError && error.message === 'reauth_required') return 'Para mexer nas conexões, entre de novo com a senha e o código ou com uma passkey (use "Sair" e entre).';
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

/**
 * `reads` are the last-read rows of the sources; each connection shows the one with its source and name, and `renderRead` draws it
 * (state, time, refresh actions). `actions` and `footer` sit in the head and at the end of the card.
 */
export function ConnectionsCard({ reads = [], renderRead, info, actions, footer }: { reads?: Read[]; renderRead?: (read: Read) => ComponentChildren; info?: string; actions?: ComponentChildren; footer?: ComponentChildren }) {
  const list = useLoad(() => api.connections(), []);
  const [editing, setEditing] = useState<{ key: string; text: string } | null>(null);
  const [editingGroup, setEditingGroup] = useState<{ key: string; text: string } | null>(null);
  const [adding, setAdding] = useState<{ source: Source; itemId: string } | null>(null);
  const [draft, setDraft] = useState<{ source: Source; itemId: string }>({ source: 'pluggy', itemId: '' });
  const [message, setMessage] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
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
  /** Asks the app to list the AUVP connections again and read them; the list is reloaded while the read runs. */
  const checkAuvp = async () => {
    setChecking(true);
    setMessage(null);
    try {
      await api.checkSource('auvp');
      setMessage('Pedido enviado. O app lista de novo as conexões do AUVP e lê as que já entram aqui; a lista atualiza sozinha.');
      for (const wait of [8_000, 25_000, 60_000]) {
        await new Promise((resolve) => setTimeout(resolve, wait));
        invalidateData();
        list.reload();
      }
      setMessage(null);
    } catch (e) {
      setMessage(e instanceof ApiError && e.status === 429 ? 'O pedido anterior foi há pouco. Espere meio minuto.' : explain(e));
    } finally {
      setChecking(false);
    }
  };
  /** Turns one product of a connection on or off. Turning off removes what the app saved of it, so it asks first. */
  const toggleProduct = (c: Conn, product: (typeof PRODUCT_LIST)[number][0]) => {
    const next = { ...c.use, [product]: !c.use[product] };
    if (c.use[product] && !window.confirm(`Deixar de usar ${PRODUCT_LIST.find(([k]) => k === product)![1].toLowerCase()} de “${c.label}” (${SOURCE_NAME[c.sourceId]})? O que o app guardou disso nesta conexão sai agora e não volta nas próximas leituras. Se outra fonte trouxer o mesmo, ela continua valendo.`)) return;
    void run(() => api.setConnectionProducts(c.sourceId, c.itemId, PRODUCT_LIST.filter(([k]) => next[k]).map(([k]) => k)));
  };
  const keyOf = (c: { sourceId: Source; itemId: string }) => `${c.sourceId}|${c.itemId}`;
  const remove = (c: { sourceId: Source; itemId: string; label: string }) => {
    if (window.confirm(`Tirar “${c.label}” (${SOURCE_NAME[c.sourceId]}) da lista de conexões? Os dados já lidos continuam no app.`)) void run(() => api.removeConnection(c.sourceId, c.itemId));
  };
  const renameAll = async (g: Group, text: string) => {
    for (const c of g.items.filter((x) => x.saved)) await api.changeConnection(c.sourceId, c.itemId, { label: text.trim() });
  };
  const readOf = (c: Conn): Read | undefined => reads.find((r) => r.sourceId === c.sourceId && r.institution === c.label);
  const idOk = ID_SHAPE.test(draft.itemId.trim());
  const saveName = (c: Conn) => void run(async () => {
    await api.changeConnection(c.sourceId, c.itemId, { label: editing!.text.trim() });
    setEditing(null);
  });
  return (
    <section class="panel connections-card">
      <div class="panel-head">
        <h2>Conexões</h2>
        <div class="actions">
          <Info label="Sobre as conexões" tip={info ? `${INFO}\n${info}` : INFO} />
          <Button size="sm" disabled={checking} title="Lista de novo as conexões que o AUVP tem e lê as que já entram aqui. Não pede ao AUVP que atualize os bancos." onClick={() => void checkAuvp()}>
            {checking ? 'Verificando…' : 'Verificar o AUVP'}
          </Button>
          {actions}
        </div>
      </div>
      {message && <div class="note" role="status">{message}</div>}
      {!list.data ? (
        <Loading error={list.error} />
      ) : (
        <>
          {list.data.connections.length === 0 && <div class="muted">Nenhuma conexão cadastrada. Adicione abaixo o id de um item do Pluggy ou do AUVP.</div>}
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
                    <span class="muted small">{g.items.length === 1 ? '1 conexão' : `${g.items.length} conexões`}</span>
                    {g.items.filter((x) => x.saved).length > 1 && <IconButton label={`Renomear todas as conexões de ${g.name}`} onClick={() => setEditingGroup({ key: g.key, text: g.name })}><PencilIcon /></IconButton>}
                  </>
                )}
              </div>
              <div class="conn-tiles">
                {g.items.map((c) => {
                  const read = readOf(c);
                  return (
                    <article key={keyOf(c)} class={c.saved ? 'conn-tile' : 'conn-tile unsaved'}>
                      <header class="conn-tile-head">
                        <div class="conn-title">
                          <span class={`badge ${c.sourceId === 'auvp' ? 'info' : ''}`}>{SOURCE_NAME[c.sourceId]}</span>
                          {editing?.key === keyOf(c) ? (
                            <form class="recat" onSubmit={(e) => { e.preventDefault(); saveName(c); }}>
                              <input aria-label={`Nome de ${c.label}`} value={editing.text} maxLength={60} onInput={(e) => setEditing({ key: editing.key, text: (e.currentTarget as HTMLInputElement).value })} />
                              <IconButton label="Salvar o nome" onClick={() => saveName(c)}><CheckIcon /></IconButton>
                              <IconButton label="Cancelar" onClick={() => setEditing(null)}><XIcon /></IconButton>
                            </form>
                          ) : (
                            <strong>{c.name && c.name !== c.label ? `${c.label} · ${c.name}` : c.label}</strong>
                          )}
                          <span class="muted small conn-id" title={c.itemId}>id {c.itemId.slice(0, 8)}</span>
                        </div>
                        {editing?.key !== keyOf(c) && c.saved && (
                          <div class="conn-actions">
                            {c.listed === false && <Button size="sm" onClick={() => void run(() => api.removeConnection(c.sourceId, c.itemId))}>Remover daqui</Button>}
                            {c.sourceId === 'pluggy' && <Button size="sm" onClick={() => void run(() => api.changeConnection(c.sourceId, c.itemId, { enabled: !c.enabled }))}>{c.enabled ? 'Pausar' : 'Ativar'}</Button>}
                            <IconButton label={`Renomear ${c.label}`} onClick={() => setEditing({ key: keyOf(c), text: c.label })}><PencilIcon /></IconButton>
                            <IconButton label={`Remover ${c.label}`} onClick={() => remove(c)}><TrashIcon /></IconButton>
                          </div>
                        )}
                      </header>
                      <div class="conn-flags">
                        {!c.saved && <span class="badge warn" data-tip="O AUVP lista esta conexão e o app já lê os dados dela, mas o nome é um palpite. Salve o nome para ela casar com a do outro lado.">sem nome salvo</span>}
                        {c.sourceId === 'pluggy' && !c.enabled && <span class="badge warn">pausada</span>}
                        {c.listed === false && <span class="badge bad" data-tip="O AUVP não lista mais esta conexão na última leitura. Se você a encerrou lá, pode tirá-la daqui.">não existe mais no AUVP</span>}
                        {c.products.positions.length > 0 && c.products.positions.every((p) => !p.shown) && <span class="badge warn" data-tip="Outra conexão da mesma conta traz as mesmas posições, mais recentes. As daqui não entram no total de Investimentos.">posições repetidas</span>}
                      </div>
                      <div class="conn-use" role="group" aria-label={`O que usar de ${c.label} (${SOURCE_NAME[c.sourceId]})`}>
                        <span class="muted small">Usar daqui:</span>
                        {PRODUCT_LIST.map(([key, name]) => (
                          <button key={key} type="button" class={c.use[key] ? 'chip on' : 'chip'} aria-pressed={c.use[key]} data-tip={c.use[key] ? `${name} desta conexão entram no app. Clique para deixar de usar.` : `${name} desta conexão estão fora do app. Clique para usar.`} onClick={() => toggleProduct(c, key)}>{name}</button>
                        ))}
                      </div>
                      {!c.saved && <AddItem source={c.sourceId} itemId={c.itemId} suggestion={c.label} onDone={list.reload} />}
                      {read && renderRead ? renderRead(read) : c.lastReadAt ? <div class="muted small">Registro visto {ago(c.lastReadAt, new Date())}</div> : null}
                      {read && g.items.filter((x) => x.sourceId === c.sourceId && x.label === c.label).length > 1 && <div class="muted small">A hora de leitura é por banco em cada fonte e vale para as conexões do {SOURCE_NAME[c.sourceId]} com este nome.</div>}
                      <Products c={c} />
                    </article>
                  );
                })}
              </div>
            </div>
          ))}
          {renderRead && orphans(list.data.connections, reads).length > 0 && (
            <div class="conn-group">
              <div class="conn-group-head"><h3>Leituras sem conexão salva</h3></div>
              <div class="conn-tiles">
                {orphans(list.data.connections, reads).map((r) => (
                  <article key={`${r.sourceId}${r.institution}`} class="conn-tile">
                    <header class="conn-tile-head"><div class="conn-title"><span class="badge">{SOURCE_NAME[r.sourceId as Source] ?? r.sourceId}</span><strong>{r.institution}</strong></div></header>
                    {renderRead(r)}
                  </article>
                ))}
              </div>
            </div>
          )}
          </div>
          <div class="conn-group conn-add">
            <div class="conn-group-head"><h3>Adicionar conexão</h3></div>
            <form class="recat" onSubmit={(e) => { e.preventDefault(); if (idOk) setAdding({ source: draft.source, itemId: draft.itemId.trim().toLowerCase() }); }}>
              <select class="select" aria-label="Fonte" value={draft.source} onChange={(e) => setDraft({ ...draft, source: (e.currentTarget as HTMLSelectElement).value as Source })}>
                <option value="pluggy">Pluggy</option>
                <option value="auvp">AUVP</option>
              </select>
              <input aria-label="Id do item" placeholder="Id do item (UUID)" value={draft.itemId} onInput={(e) => { setAdding(null); setDraft({ ...draft, itemId: (e.currentTarget as HTMLInputElement).value }); }} />
              <Button type="submit" size="sm" disabled={!idOk}>Continuar</Button>
            </form>
            {adding && <AddItem source={adding.source} itemId={adding.itemId} onDone={() => { setAdding(null); setDraft({ ...draft, itemId: '' }); list.reload(); }} />}
          </div>
        </>
      )}
      {footer}
    </section>
  );
}
