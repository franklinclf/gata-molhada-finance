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

const INFO = 'Cada linha é uma conexão que o app lê. O nome é o do banco; use o mesmo nome no Pluggy e no AUVP para o cartão e a conta casarem entre as fontes.\nMudanças valem na próxima leitura, sem reiniciar. Pausar uma conexão do Pluggy para de ler os dados dela sem apagar o que já foi lido. Remover só tira a conexão da lista.';

type Conn = ConnectionsView['connections'][number];
interface Group { key: string; name: string; items: Conn[] }

/** One group per institution, so the same bank read by two sources shows once. */
/** Last-read rows no saved connection answers for (the AUVP names an item by guess, a removed connection leaves its row until the next prune). */
function orphans(connections: Conn[], reads: Read[]): Read[] {
  return reads.filter((r) => !connections.some((c) => c.sourceId === r.sourceId && c.label === r.institution));
}

function groups(connections: Conn[]): Group[] {
  const out = new Map<string, Group>();
  for (const c of connections) {
    const found = out.get(c.institutionKey) ?? { key: c.institutionKey, name: c.label, items: [] };
    found.items.push(c);
    out.set(c.institutionKey, found);
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

const KIND_NAME: Record<string, string> = { checking: 'Conta corrente', savings: 'Poupança', credit_card: 'Cartão' };

/** The products a connection brought, each kind in its own list that opens on demand. */
function Products({ c }: { c: Conn }) {
  const { accounts, positions, loans } = c.products;
  if (accounts.length + positions.length + loans.length === 0) return <div class="muted small">Nada lido desta conexão ainda.</div>;
  return (
    <div class="connection-products">
      {accounts.length > 0 && (
        <details>
          <summary>{accounts.length === 1 ? '1 conta ou cartão' : `${accounts.length} contas e cartões`}</summary>
          <ul class="plain">
            {accounts.map((a, i) => (
              <li key={i}>{a.name} <span class="muted small">{KIND_NAME[a.kind] ?? a.kind}{a.last4 ? ` final ${a.last4}` : ''}</span></li>
            ))}
          </ul>
        </details>
      )}
      {positions.length > 0 && (
        <details>
          <summary>{positions.length === 1 ? '1 posição' : `${positions.length} posições`}{positions.some((p) => !p.shown) && <span class="muted small"> ({positions.filter((p) => !p.shown).length} repetidas)</span>}</summary>
          <ul class="plain">
            {positions.map((p, i) => (
              <li key={i} class={p.shown ? '' : 'muted'}>{p.code ? `${p.code} · ` : ''}{p.name}{!p.shown && <span class="small"> (outra conexão da mesma conta vale no lugar)</span>}</li>
            ))}
          </ul>
        </details>
      )}
      {loans.length > 0 && (
        <details>
          <summary>{loans.length === 1 ? '1 empréstimo' : `${loans.length} empréstimos`}</summary>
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

type Read = FreshnessView['sources'][number];

/**
 * `reads` are the last-read rows of the sources; each connection shows the one with its source and name, and `renderRead` draws it
 * (state, time, refresh actions). `actions` and `footer` sit in the head and at the end of the card.
 */
export function ConnectionsCard({ reads = [], renderRead, info, actions, footer }: { reads?: Read[]; info?: string; renderRead?: (read: Read) => ComponentChildren; actions?: ComponentChildren; footer?: ComponentChildren }) {
  const list = useLoad(() => api.connections(), []);
  const [editing, setEditing] = useState<{ key: string; text: string } | null>(null);
  const [editingGroup, setEditingGroup] = useState<{ key: string; text: string } | null>(null);
  const [adding, setAdding] = useState<{ source: Source; itemId: string } | null>(null);
  const [draft, setDraft] = useState<{ source: Source; itemId: string }>({ source: 'pluggy', itemId: '' });
  const [message, setMessage] = useState<string | null>(null);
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
  const keyOf = (c: { sourceId: Source; itemId: string }) => `${c.sourceId}|${c.itemId}`;
  const remove = (c: { sourceId: Source; itemId: string; label: string }) => {
    if (window.confirm(`Tirar “${c.label}” (${SOURCE_NAME[c.sourceId]}) da lista de conexões? Os dados já lidos continuam no app.`)) void run(() => api.removeConnection(c.sourceId, c.itemId));
  };
  const renameAll = async (g: Group, text: string) => {
    for (const c of g.items) await api.changeConnection(c.sourceId, c.itemId, { label: text.trim() });
  };
  const readOf = (c: Conn): Read | undefined => reads.find((r) => r.sourceId === c.sourceId && r.institution === c.label);
  const idOk = ID_SHAPE.test(draft.itemId.trim());
  return (
    <section class="panel">
      <div class="panel-head">
        <h2>Conexões</h2>
        <div class="actions">
          <Info label="Sobre as conexões" tip={info ? `${INFO}\n${info}` : INFO} />
          {actions}
        </div>
      </div>
      {!list.data ? (
        <Loading error={list.error} />
      ) : (
        <>
          {list.data.connections.length === 0 && <div class="muted">Nenhuma conexão cadastrada. Adicione abaixo o id de um item do Pluggy ou do AUVP.</div>}
          {groups(list.data.connections).map((g) => (
            <div key={g.key} class="connection-group">
              <div class="connection-head">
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
                    {g.items.length > 1 && <IconButton label={`Renomear todas as conexões de ${g.name}`} onClick={() => setEditingGroup({ key: g.key, text: g.name })}><PencilIcon /></IconButton>}
                  </>
                )}
              </div>
              <ul class="rows">
                {g.items.map((c) => (
                  <li key={keyOf(c)} class="connection-row">
                    <div class="grow">
                      {editing?.key === keyOf(c) ? (
                        <form class="recat" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.changeConnection(c.sourceId, c.itemId, { label: editing.text.trim() }); setEditing(null); }); }}>
                          <input aria-label={`Nome de ${c.label}`} value={editing.text} maxLength={60} onInput={(e) => setEditing({ key: editing.key, text: (e.currentTarget as HTMLInputElement).value })} />
                          <IconButton label="Salvar o nome" onClick={() => void run(async () => { await api.changeConnection(c.sourceId, c.itemId, { label: editing.text.trim() }); setEditing(null); })}><CheckIcon /></IconButton>
                          <IconButton label="Cancelar" onClick={() => setEditing(null)}><XIcon /></IconButton>
                        </form>
                      ) : (
                        <div>
                          <strong>{SOURCE_NAME[c.sourceId]}</strong>{c.label !== g.name && <span> {c.label}</span>} <span class="muted small" data-tip={c.itemId}>{c.itemId.slice(0, 8)}…</span>
                          {c.sourceId === 'pluggy' && !c.enabled && <span class="badge warn">pausada</span>}
                          {c.listed === false && <span class="badge bad" data-tip="O AUVP não lista mais esta conexão na última leitura. Se você a encerrou lá, pode tirá-la daqui.">não existe mais no AUVP</span>}
                          {c.products.positions.length > 0 && c.products.positions.every((p) => !p.shown) && <span class="badge warn" data-tip="Outra conexão da mesma conta traz as mesmas posições, mais recentes. As daqui não entram no total de Investimentos.">posições repetidas</span>}
                        </div>
                      )}
                    </div>
                    {editing?.key !== keyOf(c) && (
                      <div class="source-actions">
                        {c.listed === false && <Button size="sm" onClick={() => void run(() => api.removeConnection(c.sourceId, c.itemId))}>Remover daqui</Button>}
                        {c.sourceId === 'pluggy' && <Button size="sm" onClick={() => void run(() => api.changeConnection(c.sourceId, c.itemId, { enabled: !c.enabled }))}>{c.enabled ? 'Pausar' : 'Ativar'}</Button>}
                        <IconButton label={`Renomear ${c.label}`} onClick={() => setEditing({ key: keyOf(c), text: c.label })}><PencilIcon /></IconButton>
                        <IconButton label={`Remover ${c.label}`} onClick={() => remove(c)}><TrashIcon /></IconButton>
                      </div>
                    )}
                    {editing?.key !== keyOf(c) && (
                      <div class="connection-body">
                        {readOf(c) && renderRead ? renderRead(readOf(c)!) : <div class="muted small">{c.lastReadAt ? `Registro visto ${ago(c.lastReadAt, new Date())}` : 'Sem hora de leitura'}</div>}
                        <Products c={c} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {orphans(list.data.connections, reads).length > 0 && renderRead && (
            <>
              <h3>Leituras sem conexão salva</h3>
              <ul class="rows">
                {orphans(list.data.connections, reads).map((r) => (
                  <li key={`${r.sourceId}${r.institution}`} class="connection-row"><div class="connection-body"><strong>{r.institution}</strong> <span class="muted">{SOURCE_NAME[r.sourceId as Source] ?? r.sourceId}</span>{renderRead(r)}</div></li>
                ))}
              </ul>
            </>
          )}
          {list.data.unnamed.length > 0 && (
            <>
              <h3>Itens do AUVP sem nome</h3>
              <div class="muted small">O app deu um nome por palpite a estes itens. Nomeie com o mesmo nome do banco no Pluggy para o cartão e a conta casarem.</div>
              <ul class="rows">
                {list.data.unnamed.map((u) => (
                  <li key={u.itemId} class="connection-row">
                    <div class="grow">
                      <div class="muted small" data-tip={u.itemId}>{u.itemId.slice(0, 8)}…</div>
                      <AddItem source="auvp" itemId={u.itemId} suggestion={u.guess ?? ''} onDone={list.reload} />
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
          <h3>Adicionar conexão</h3>
          <form class="recat" onSubmit={(e) => { e.preventDefault(); if (idOk) setAdding({ source: draft.source, itemId: draft.itemId.trim().toLowerCase() }); }}>
            <select class="select" aria-label="Fonte" value={draft.source} onChange={(e) => setDraft({ ...draft, source: (e.currentTarget as HTMLSelectElement).value as Source })}>
              <option value="pluggy">Pluggy</option>
              <option value="auvp">AUVP</option>
            </select>
            <input aria-label="Id do item" placeholder="Id do item (UUID)" value={draft.itemId} onInput={(e) => { setAdding(null); setDraft({ ...draft, itemId: (e.currentTarget as HTMLInputElement).value }); }} />
            <Button type="submit" size="sm" disabled={!idOk}>Continuar</Button>
          </form>
          {adding && <AddItem source={adding.source} itemId={adding.itemId} onDone={() => { setAdding(null); setDraft({ ...draft, itemId: '' }); list.reload(); }} />}
        </>
      )}
      {message && <div class="note bad-text" role="alert">{message}</div>}
      {footer}
    </section>
  );
}
