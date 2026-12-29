import { useState } from 'preact/hooks';
import { askConfirm } from './confirm.ts';
import { DateField } from './DateField.tsx';
import { offerUndo } from './undo.ts';
import { api } from './api.ts';
import type { CommitmentsView } from './api.ts';
import { CategorySelect } from './CategorySelect.tsx';
import { Badge, Button, Field, Panel, Tabs } from './ds.tsx';
import { brl, dayMonth, parseBrl, signedBrl } from './format.ts';
import { useLoad } from './hooks.ts';
import { Info } from './Info.tsx';
import { invalidateData } from './invalidate.ts';
import { IconButton, PencilIcon, TrashIcon } from './icons.tsx';
import { Select } from './Select.tsx';
import { Loading } from './ui.tsx';

type Item = CommitmentsView['items'][number];

const INFO = 'Um pagamento ou recebimento que você já sabe que vai acontecer e que o banco ainda não mostra: um boleto, o débito automático da luz ou da internet. Ele entra no livre para gastar, no saldo projetado e no Calendário.\nQuando uma transação de verdade aparece na conta, entre 3 dias antes e 10 dias depois da data, no mesmo sentido e com valor até 10% diferente, ela toma o lugar do compromisso e ele deixa de contar. Se o valor varia, preencha "Texto da transação": qualquer valor que tenha esse texto na descrição vale.\nSe a data passa e nada aparece, ele continua contando como devido hoje por até 30 dias.';

interface Form {
  description: string;
  amount: string;
  day: string;
  direction: 'in' | 'out';
  accountId: string;
  category: string;
  matchText: string;
}
const EMPTY: Form = { description: '', amount: '', day: '', direction: 'out', accountId: '', category: '', matchText: '' };
const reais = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');
const formOf = (i: Item): Form => ({ description: i.description, amount: reais(i.amount), day: i.day, direction: i.direction, accountId: i.accountId ?? '', category: i.category ?? '', matchText: i.matchText ?? '' });

const STATE_TEXT: Record<Item['state'], string> = { upcoming: 'esperado', late: 'atrasado', fulfilled: 'cumprido', expired: 'não apareceu', cancelled: 'cancelado' };

/** One-off payments and receipts the owner expects, typed in by hand. The real transaction replaces each one when it comes. */
export function Commitments({ hidden, onChanged }: { hidden: boolean; onChanged: () => void }) {
  const list = useLoad(() => api.commitments(), []);
  const [form, setForm] = useState<Form | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const changed = () => {
    invalidateData();
    list.reload();
    onChanged();
  };
  const amount = form ? parseBrl(form.amount) : null;
  const ready = form !== null && form.description.trim() !== '' && amount !== null && amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(form.day);
  const save = async () => {
    if (!form || !ready || amount === null) return;
    setMessage(null);
    try {
      await api.saveCommitment(editing, { day: form.day, amount, direction: form.direction, description: form.description.trim(), category: form.category === '' ? null : form.category, accountId: form.accountId === '' ? null : form.accountId, matchText: form.matchText.trim() === '' ? null : form.matchText.trim() });
      setForm(null);
      setEditing(null);
      changed();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível salvar.');
    }
  };
  const run = async (work: () => Promise<unknown>) => {
    setMessage(null);
    try {
      await work();
      changed();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível concluir.');
    }
  };
  // Cancelling can be taken back, so it happens at once and offers the way back.
  const cancel = async (i: Item) => {
    setMessage(null);
    try {
      await api.saveCommitment(i.id, { cancelled: true });
      changed();
      offerUndo({ message: `“${i.description}” foi cancelado.`, undo: () => api.saveCommitment(i.id, { cancelled: false }).then(changed) });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível concluir.');
    }
  };
  const open = (i: Item) => i.state === 'upcoming' || i.state === 'late';
  const items = list.data?.items ?? [];
  const waiting = items.filter(open);
  const done = items.filter((i) => !open(i));
  const row = (i: Item) => (
    <li key={i.id} class="commitment-row">
      <span class="muted">{dayMonth(i.day)}</span>
      <span class="grow clip wrap-phone">
        {i.description} {i.state !== 'upcoming' && <Badge tone={i.state === 'late' ? 'bad' : 'muted'}>{STATE_TEXT[i.state]}</Badge>}
        <small class="muted">
          {i.accountName ? ` · ${i.accountName}` : ''}
          {i.category ? ` · ${i.category}` : ''}
          {i.state === 'fulfilled' && i.fulfilledBy ? ` · veio em ${dayMonth(i.fulfilledBy.day)}: ${i.fulfilledBy.description}` : ''}
        </small>
      </span>
      <strong class={i.direction === 'in' ? 'money good-text' : 'money'}>{signedBrl(i.direction === 'in' ? i.amount : -i.amount, hidden)}</strong>
      {i.state !== 'fulfilled' && (
        <IconButton label={`Editar ${i.description}`} onClick={() => { setEditing(i.id); setForm(formOf(i)); }}>
          <PencilIcon />
        </IconButton>
      )}
      {i.state === 'cancelled' ? (
        <Button size="sm" onClick={() => void run(() => api.saveCommitment(i.id, { cancelled: false }))}>Reativar</Button>
      ) : (
        i.state !== 'fulfilled' && <Button size="sm" onClick={() => void cancel(i)}>Cancelar</Button>
      )}
      <IconButton label={`Excluir ${i.description}`} onClick={() => void askConfirm({ message: `Excluir o compromisso “${i.description}” e tirá-lo das previsões?`, action: 'Excluir', danger: true }).then((ok) => void (ok && run(() => api.deleteCommitment(i.id))))}>
        <TrashIcon />
      </IconButton>
    </li>
  );
  return (
    <Panel
      title="Compromissos"
      actions={
        <div class="actions">
          <Info label="Sobre os compromissos" tip={INFO} />
          {form === null && <Button size="sm" variant="primary" onClick={() => { setEditing(null); setForm({ ...EMPTY }); }}>Novo compromisso</Button>}
        </div>
      }
    >
      {form && (
        <form class="commitment-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Tabs label="Sentido" value={form.direction} onChange={(direction) => setForm({ ...form, direction })} items={[{ id: 'out', label: 'Saída' }, { id: 'in', label: 'Entrada' }]} />
          <Field label="Descrição"><input aria-label="Descrição" maxLength={200} placeholder="Conta de luz" value={form.description} onInput={(e) => setForm({ ...form, description: (e.currentTarget as HTMLInputElement).value })} /></Field>
          <Field label="Valor (R$)"><input aria-label="Valor" inputMode="decimal" placeholder="150,00" value={form.amount} onInput={(e) => setForm({ ...form, amount: (e.currentTarget as HTMLInputElement).value })} /></Field>
          <Field label="Data"><DateField label="Data" value={form.day} onChange={(day) => setForm({ ...form, day })} /></Field>
          <Field label="Conta" group><Select value={form.accountId} onChange={(v) => setForm({ ...form, accountId: v })} options={(list.data?.accounts ?? []).map((a) => ({ value: a.id, label: a.name }))} emptyLabel="Qualquer conta" ariaLabel="Conta" /></Field>
          <Field label="Categoria" group><CategorySelect value={form.category} onChange={(v) => setForm({ ...form, category: v })} emptyLabel="Sem categoria" /></Field>
          <Field label="Texto da transação (opcional)"><input aria-label="Texto da transação" maxLength={60} placeholder="enel" value={form.matchText} onInput={(e) => setForm({ ...form, matchText: (e.currentTarget as HTMLInputElement).value })} /></Field>
          <div class="dialog-foot">
            <Button variant="link" onClick={() => { setForm(null); setEditing(null); }}>Cancelar</Button>
            <Button type="submit" variant="primary" disabled={!ready}>{editing === null ? 'Adicionar' : 'Salvar'}</Button>
          </div>
        </form>
      )}
      {message && <div class="error" role="alert">{message}</div>}
      {!list.data ? <Loading error={list.error} /> : waiting.length === 0 ? <div class="muted commitment-empty">Nenhum compromisso esperado.</div> : <ul class="rows">{waiting.map(row)}</ul>}
      {done.length > 0 && (
        <>
          <Button variant="ghost" size="sm" class="commitment-history" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>{showDone ? 'Esconder' : 'Ver'} os cumpridos e cancelados ({done.length})</Button>
          {showDone && <ul class="rows">{done.map(row)}</ul>}
        </>
      )}
    </Panel>
  );
}
