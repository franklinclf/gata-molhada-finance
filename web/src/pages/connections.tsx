import { useState } from 'preact/hooks';
import { Button } from '../ds.tsx';
import { ApiError, api } from '../api.ts';
import { CheckIcon, IconButton, PencilIcon, TrashIcon, XIcon } from '../icons.tsx';
import { Info } from '../Info.tsx';
import { invalidateData } from '../invalidate.ts';
import { useLoad } from '../hooks.ts';
import { Loading } from '../ui.tsx';

type Source = 'pluggy' | 'auvp';
const SOURCE_NAME: Record<Source, string> = { pluggy: 'Pluggy', auvp: 'AUVP' };
const ID_SHAPE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const INFO = 'Cada linha é uma conexão que o app lê. O nome é o do banco; use o mesmo nome no Pluggy e no AUVP para o cartão e a conta casarem entre as fontes.\nMudanças valem na próxima leitura, sem reiniciar. Pausar uma conexão do Pluggy para de ler os dados dela sem apagar o que já foi lido. Remover só tira a conexão da lista.';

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

export function ConnectionsCard() {
  const list = useLoad(() => api.connections(), []);
  const [editing, setEditing] = useState<{ key: string; text: string } | null>(null);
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
  const idOk = ID_SHAPE.test(draft.itemId.trim());
  return (
    <section class="panel">
      <div class="panel-head">
        <h2>Conexões</h2>
        <Info label="Sobre as conexões" tip={INFO} />
      </div>
      {!list.data ? (
        <Loading error={list.error} />
      ) : (
        <>
          {list.data.connections.length === 0 && <div class="muted">Nenhuma conexão cadastrada. Adicione abaixo o id de um item do Pluggy ou do AUVP.</div>}
          <ul class="rows">
            {list.data.connections.map((c) => (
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
                      <strong>{c.label}</strong> <span class="muted">{SOURCE_NAME[c.sourceId]}</span> <span class="muted small" data-tip={c.itemId}>{c.itemId.slice(0, 8)}…</span>
                      {c.sourceId === 'pluggy' && !c.enabled && <span class="badge warn">pausada</span>}
                      {c.listed === false && <span class="badge bad" data-tip="O AUVP não lista mais esta conexão na última leitura. Se você a encerrou lá, pode tirá-la daqui.">não existe mais no AUVP</span>}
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
              </li>
            ))}
          </ul>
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
    </section>
  );
}
