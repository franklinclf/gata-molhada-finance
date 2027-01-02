import { useState } from 'preact/hooks';
import type { DeductionItem } from '../../../src/api/tax-history.ts';
import { api } from '../api.ts';
import { askConfirm } from '../confirm.ts';
import { Badge, Button, Tabs } from '../ds.tsx';
import { brl, dayMonth, parseBrl } from '../format.ts';
import { offerUndo } from '../undo.ts';
import { ErrorLine, useSave, valueOf } from './taxes-common.tsx';

/** One amount and its button, in the place where it is asked. */
export function AmountForm({ label, initial = '', onSave, onCancel }: { label: string; initial?: string; onSave: (cents: number) => Promise<unknown>; onCancel?: () => void }) {
  const [text, setText] = useState(initial);
  const { error, busy, run, setError } = useSave();
  const submit = () => {
    const cents = parseBrl(text, { allowZero: true });
    if (cents === null) return setError('Use o formato 1.234,56.');
    void run(() => onSave(cents)).then((ok) => void (ok && onCancel?.()));
  };
  return (
    <form class="tax-inline" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <input inputMode="decimal" aria-label={label} placeholder="R$ 0,00" value={text} onInput={(e) => setText(valueOf(e))} />
      <Button type="submit" variant="primary" size="sm" disabled={busy || text.trim() === ''}>Salvar</Button>
      {onCancel && <Button variant="link" onClick={onCancel}>Cancelar</Button>}
      <ErrorLine text={error} />
    </form>
  );
}

/** The expenses of the statement that may be deducted, each with its yes or no. */
export function DeductionRows({ items, hidden }: { items: DeductionItem[]; hidden: boolean }) {
  const { error, run } = useSave();
  return (
    <>
      <ErrorLine text={error} />
      <ul class="rows tax-items">
        {items.map((x) => (
          <li key={x.id}>
            <span class="muted tax-day">{dayMonth(x.day)}</span>
            <span class="tax-item-name">{x.name} {x.amount < 0 ? <Badge tone="info">reembolso</Badge> : !x.likely && <Badge tone="warn" tip="Confira se esta despesa é dedutível.">confira</Badge>}</span>
            <span class="money">{brl(x.amount, hidden)}</span>
            <Tabs kind="seg" label={`Deduzir ${x.name}`} items={[{ id: 'yes', label: x.amount < 0 ? 'Descontar' : 'Deduzir' }, { id: 'no', label: 'Não' }]} value={x.confirmed === null ? '' : x.confirmed ? 'yes' : 'no'} onChange={(v) => void run(() => api.saveTaxMark('deduction', x.id, v === 'yes'))} />
          </li>
        ))}
      </ul>
    </>
  );
}

type Bulk = { list: DeductionItem[]; value: boolean; action: string; ask: string; done: string };

/**
 * Takes at once every expense the words of the statement point to, or turns down all the others. Reimbursements are never turned down
 * in bulk, as that would raise the deduction. Undoing asks about them again.
 */
export function DeductLikely({ items }: { items: DeductionItem[] }) {
  const { error, busy, run } = useSave();
  const open = items.filter((i) => i.confirmed === null);
  const likely = open.filter((i) => i.likely);
  const others = open.filter((i) => !i.likely && i.amount > 0);
  const bulk: Bulk[] = [
    { list: likely, value: true, action: `Deduzir as ${likely.length} prováveis`, ask: `Deduzir ${likely.length} despesas de uma vez?`, done: `${likely.length} despesas entraram nas deduções.` },
    { list: others, value: false, action: `Não deduzir as outras ${others.length}`, ask: `Deixar ${others.length} despesas fora das deduções?`, done: `${others.length} despesas ficaram fora das deduções.` },
  ].filter((b) => b.list.length >= 2);
  if (bulk.length === 0) return null;
  const mark = async (list: DeductionItem[], value: boolean | null) => {
    for (const item of list) await api.saveTaxMark('deduction', item.id, value);
  };
  const apply = async (b: Bulk) => {
    if (b.list.length > 20 && !(await askConfirm({ message: b.ask, action: b.value ? 'Deduzir' : 'Não deduzir' }))) return;
    void run(async () => {
      await mark(b.list, b.value);
      offerUndo({ message: b.done, undo: () => mark(b.list, null) });
    });
  };
  return (
    <>
      {bulk.map((b) => <Button key={b.action} size="sm" disabled={busy} onClick={() => void apply(b)}>{b.action}</Button>)}
      <ErrorLine text={error} />
    </>
  );
}
