import { useState } from 'preact/hooks';
import { IconButton, PencilIcon, XIcon } from './icons.tsx';
import { api } from './api.ts';
import type { RecurringItem } from './api.ts';
import { askConfirm } from './confirm.ts';
import { Badge, Button, Field } from './ds.tsx';
import { offerUndo } from './undo.ts';
import { Loading } from './ui.tsx';
import { brl, dayMonth, parseBrl, signedBrl } from './format.ts';
import { useLoad } from './hooks.ts';
import { invalidateData } from './invalidate.ts';
import { draftOf, IncomeForm, readDraft, type Draft } from './IncomePanel.tsx';
import { recurringWhen } from './pages/page-logic.ts';
import { Select } from './Select.tsx';

const rowId = (r: RecurringItem): string => `${r.key}|${r.dayOfMonth}`;
const centsText = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');

interface RowBadge {
  text: string;
  tone: 'info' | 'muted' | 'bad' | 'warn';
  tip?: string;
}

/** The marks of a recurring item, in the order they are shown. They wrap onto their own line and, on a phone, read as one dotted line. */
function badges(r: RecurringItem, loan: boolean, hidden: boolean): RowBadge[] {
  const list: Array<RowBadge | false> = [
    loan && { text: 'Empréstimo', tone: 'info' },
    r.label === 'subscription' && { text: 'assinatura', tone: 'info' },
    r.manual && !loan && { text: 'marcada por você', tone: 'muted' },
    r.edited && { text: 'ajustada por você', tone: 'muted' },
    r.kind === 'variable' && { text: 'valor varia', tone: 'muted' },
    r.account === 'card' && { text: 'no cartão', tone: 'muted' },
    r.late && { text: 'atrasado', tone: 'bad' },
    r.stale && { text: 'parou de cobrar', tone: 'muted' },
    r.possible && { text: 'parece recorrente', tone: 'warn', tip: 'Duas cobranças iguais com um mês de intervalo. Só entra nas previsões depois que você confirmar.' },
    r.change != null && { text: `${r.change.to > r.change.from ? 'subiu' : 'baixou'} de ${brl(r.change.from, hidden)}`, tone: 'warn', tip: `O valor mudou em ${dayMonth(r.change.on)} e se manteve.` },
    !r.regular && !r.stale && !r.possible && { text: 'sem periodicidade clara', tone: 'muted' },
    r.manual && !loan && r.occurrences === 1 && { text: 'só 1 cobrança até agora', tone: 'muted' },
  ];
  return list.filter((b): b is RowBadge => b !== false);
}

/** The registered income that stands for a detected credit: about the same amount, within 5 days of the same day (the rule the outlook uses). */
function registeredFor(r: RecurringItem, items: Array<{ id: number; name: string; amount: number; dayOfMonth: number; nonBusinessRule: 'previous' | 'next' | 'keep' }>) {
  const paired = r.registered ? items.find((i) => i.amount === r.registered!.amount && i.dayOfMonth === r.registered!.dayOfMonth) : undefined;
  return paired ?? items.find((i) => Math.abs(i.amount - r.amount) <= r.amount * 0.1 && Math.abs(i.dayOfMonth - r.dayOfMonth) <= 5) ?? null;
}

/**
 * The bills and incomes that repeat. Each row opens its editor right below it: an expense can be renamed, given another expected
 * amount and day, or taken out of the list ("Não é recorrente", with "Desfazer"); an income is edited through the registered income,
 * the same form as in Contas. Items taken out stay one tap away under "Fora da lista".
 */
export function RecurringList({ items, today, hidden, onChanged }: { items: RecurringItem[]; today: string; hidden: boolean; onChanged: () => void }) {
  const income = useLoad(() => api.income(), []);
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showOut, setShowOut] = useState(false);

  const done = () => {
    setOpen(null);
    income.reload();
    onChanged();
    invalidateData();
  };
  const run = async (work: () => Promise<unknown>) => {
    setMessage(null);
    try {
      await work();
      done();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível salvar.');
    }
  };
  /** Does a change that can be taken back at once and offers the way back. */
  const reversible = (work: () => Promise<unknown>, message: string, back: () => Promise<unknown>) =>
    run(async () => {
      await work();
      offerUndo({ message, undo: () => back().then(done) });
    });
  // An item the owner marked only leaves the list when the mark says so; ignoring it would be overridden by the mark.
  const remove = (r: RecurringItem) =>
    reversible(
      () => (r.manual ? api.markRecurring(r.key, 'none') : api.ignoreRecurring(r.key, true)),
      `“${r.name}” saiu da lista.`,
      () => (r.manual ? api.markRecurring(r.key, r.label === 'subscription' ? 'subscription' : 'recurring') : api.ignoreRecurring(r.key, false)),
    );
  const confirm = (r: RecurringItem) => run(() => api.markRecurring(r.key, 'recurring'));
  const split = (key: string) => run(() => api.mergeRecurring(key, null));
  const join = (from: RecurringItem, into: string, intoName: string) => reversible(() => api.mergeRecurring(from.key, into), `“${from.name}” agora conta como “${intoName}”.`, () => api.mergeRecurring(from.key, null));
  const link = (r: RecurringItem, transactionId: string) =>
    reversible(
      () => api.linkRecurring({ key: r.key, dayOfMonth: r.dayOfMonth, transactionId }),
      `“${r.name}” conta como ${r.direction === 'in' ? 'recebida' : 'paga'}.`,
      () => api.linkRecurring({ key: r.key, dayOfMonth: r.dayOfMonth, transactionId, linked: false }),
    );
  const unlink = (r: RecurringItem) => run(() => api.linkRecurring({ key: r.key, dayOfMonth: r.dayOfMonth, transactionId: r.linked!.transactionId, linked: false }));
  const restore = (key: string) => run(() => api.ignoreRecurring(key, false));

  return (
    <>
      {message && <div class="error">{message}</div>}
      {items.length === 0 ? (
        <div class="empty">Nenhuma ainda.</div>
      ) : (
        <ul class="mini-grid wide recurring-grid">
          {items.map((r) => {
            const id = rowId(r);
            // A loan comes from its registration in Contas, so it has nothing to edit or remove here.
            const loan = r.key.startsWith('loan:');
            const marks = badges(r, loan, hidden);
            return (
              <li key={id} class={open === id ? 'recurring-row editing' : 'recurring-row'}>
                <div class="rc-head">
                  <span class="rc-name" data-tip={r.name}>{r.name}</span>
                  <strong class={r.direction === 'in' ? 'money good-text' : 'money'}>{signedBrl(r.direction === 'in' ? r.amount : -r.amount, hidden)}</strong>
                  {r.possible && <Button size="sm" variant="primary" onClick={() => void confirm(r)}>Confirmar</Button>}
                  {!loan && (
                    <IconButton label={open === id ? 'Fechar a edição' : 'Editar'} onClick={() => setOpen(open === id ? null : id)}>
                      {open === id ? <XIcon /> : <PencilIcon />}
                    </IconButton>
                  )}
                </div>
                <div class="muted rc-meta">{loan ? `${r.remaining?.length ?? 0} parcelas restantes · próxima ${dayMonth(r.nextDay)} · última ${dayMonth(r.endsOn ?? r.nextDay)}` : r.regular && !r.stale ? recurringWhen(r, today) : r.possible ? `${r.occurrences} vezes · última ${dayMonth(r.lastDay)} · próxima ${dayMonth(r.nextDay)}` : `${r.occurrences} ${r.occurrences === 1 ? 'vez' : 'vezes'} · última ${dayMonth(r.lastDay)}`}</div>
                {marks.length > 0 && (
                  <div class="rc-badges">
                    {marks.map((b) => <Badge key={b.text} tone={b.tone} tip={b.tip}>{b.text}</Badge>)}
                  </div>
                )}
                {r.registered && r.registered.amount !== r.amount && <div class="muted small">A previsão usa a renda cadastrada ({brl(r.registered.amount, hidden)}, dia {r.registered.dayOfMonth}), não este valor.</div>}
                {r.merged.length > 0 && (
                  <div class="muted small">
                    Inclui: {r.merged.map((n, i) => (
                      <span key={n}>
                        {i > 0 && ', '}
                        {n} <Button variant="link" data-tip="Separa este nome de novo" onClick={() => void split(`${r.direction}|${n.toLowerCase()}`)}>desfazer</Button>
                      </span>
                    ))}
                  </div>
                )}
                {r.late && !loan && <PaymentPicker item={r} hidden={hidden} onPick={(transactionId) => void link(r, transactionId)} />}
                {r.linked && (
                  <div class="muted small">
                    {r.direction === 'in' ? 'Recebida' : 'Paga'} em {dayMonth(r.linked.day)}: {r.linked.name}, {brl(r.linked.amount, hidden)} <Button variant="link" data-tip="Desfaz a ligação com esta transação" onClick={() => void unlink(r)}>Desfazer</Button>
                  </div>
                )}
                {open === id && !loan && (
                  <div class="recurring-edit">
                    {r.direction === 'out' ? (
                      <ExpenseEditor item={r} others={items.filter((o) => o.key !== r.key && o.direction === r.direction && !o.key.includes('#') && !o.key.startsWith('loan:'))} onMerge={(into, name) => join(r, into, name)} onSave={(edit) => run(() => api.overrideRecurring(r.key, edit))} onRemove={() => remove(r)} onCancel={() => setOpen(null)} onError={setMessage} />
                    ) : (
                      <IncomeEditor item={r} registered={income.data ? registeredFor(r, income.data.items) : null} ready={income.data !== undefined} onRun={run} onRemove={() => remove(r)} onCancel={() => setOpen(null)} onError={setMessage} />
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Button variant="ghost" size="sm" class="commitment-history" aria-expanded={showOut} onClick={() => setShowOut(!showOut)}>
        {showOut ? 'Esconder os que saíram da lista' : 'Ver os que saíram da lista'}
      </Button>
      {showOut && <IgnoredList hidden={hidden} onRestore={restore} />}
    </>
  );
}

/** For a late item: the owner points at the transaction that paid it. The transactions are read only when asked for. */
function PaymentPicker({ item, hidden, onPick }: { item: RecurringItem; hidden: boolean; onPick: (transactionId: string) => void }) {
  const [asked, setAsked] = useState(false);
  const label = item.direction === 'in' ? 'Já recebi' : 'Já paguei';
  if (!asked) return <div><Button size="sm" data-tip="Escolher a transação que pagou este mês" onClick={() => setAsked(true)}>{label}</Button></div>;
  return <PaymentChoices item={item} hidden={hidden} onPick={onPick} />;
}

function PaymentChoices({ item, hidden, onPick }: { item: RecurringItem; hidden: boolean; onPick: (transactionId: string) => void }) {
  const list = useLoad(() => api.paymentCandidates(item.key), [item.key]);
  if (!list.data) return <Loading error={list.error} />;
  if (list.data.items.length === 0) return <div class="muted small">Nenhuma transação recente para ligar.</div>;
  return (
    <div>
      <Select ariaLabel={`Transação que pagou ${item.name}`} value="" placeholder="Escolher a transação…" searchable options={list.data.items.map((c) => ({ value: c.id, label: `${dayMonth(c.day)} · ${c.name} · ${brl(c.amount, hidden)}` }))} onChange={(id) => id !== '' && onPick(id)} />
    </div>
  );
}

/** Name shown, expected amount and day of an expense. A field left as the app detected it is not saved as a correction. */
function ExpenseEditor({ item, others, onMerge, onSave, onRemove, onCancel, onError }: { item: RecurringItem; others: RecurringItem[]; onMerge: (into: string, name: string) => void; onSave: (edit: { name: string | null; amount: number | null; dayOfMonth: number | null }) => void; onRemove: () => void; onCancel: () => void; onError: (m: string | null) => void }) {
  const [name, setName] = useState(item.name);
  const [amount, setAmount] = useState(centsText(item.amount));
  const [day, setDay] = useState(String(item.dayOfMonth));
  return (
    <form
      class="income-form"
      onSubmit={(e) => {
        e.preventDefault();
        const cents = parseBrl(amount);
        if (cents === null) return onError('Digite um valor maior que zero.');
        const dayNumber = Number(day);
        if (!Number.isInteger(dayNumber) || dayNumber < 1 || dayNumber > 31) return onError('Digite o dia do mês, de 1 a 31.');
        if (name.trim() === '') return onError('Digite um nome.');
        onError(null);
        onSave({ name: name.trim(), amount: cents, dayOfMonth: dayNumber });
      }}
    >
      <Field label="Nome na lista">
        <input aria-label="Nome na lista" value={name} maxLength={60} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
      </Field>
      <Field label="Valor esperado (R$)">
        <input aria-label="Valor esperado" inputMode="decimal" value={amount} onInput={(e) => setAmount((e.currentTarget as HTMLInputElement).value)} />
      </Field>
      <Field label="Dia do mês">
        <input aria-label="Dia do mês" type="number" min="1" max="31" value={day} onInput={(e) => setDay((e.currentTarget as HTMLInputElement).value)} />
      </Field>
      <div class="form-extra">
        {item.edited && (
          <Button variant="link" data-tip="Volta ao nome, valor e dia que o app achou nas transações" onClick={() => onSave({ name: null, amount: null, dayOfMonth: null })}>
            Usar o que o app achou
          </Button>
        )}
        <Button variant="link" data-tip="Sai desta lista e do calendário" onClick={onRemove}>Não é recorrente</Button>
        {others.length > 0 && !item.key.includes('#') && (
          <Select ariaLabel="Juntar com outro item" value="" placeholder="Juntar com…" searchable options={others.map((o) => ({ value: o.key, label: o.name }))} onChange={(into) => into !== '' && onMerge(into, others.find((o) => o.key === into)?.name ?? '')} />
        )}
      </div>
      <div class="dialog-foot">
        <Button variant="link" onClick={onCancel}>Cancelar</Button>
        <Button type="submit" variant="primary" disabled={name.trim() === ''}>Salvar</Button>
      </div>
    </form>
  );
}

/** An income is edited through the registered income: the one that stands for this credit, or a new one filled with what the app saw. */
function IncomeEditor({ item, registered, ready, onRun, onRemove, onCancel, onError }: { item: RecurringItem; registered: ReturnType<typeof registeredFor>; ready: boolean; onRun: (work: () => Promise<unknown>) => Promise<void>; onRemove: () => void; onCancel: () => void; onError: (m: string | null) => void }) {
  const [form, setForm] = useState<Draft>(() => draftOf(registered ? { ...registered } : { name: item.name, amount: item.amount, dayOfMonth: item.dayOfMonth }));
  if (!ready) return <Loading />;
  return (
    <>
      <div class="muted">{registered ? 'A previsão usa a renda fixa abaixo.' : 'Ainda não é renda fixa: salvar cadastra com o dia e o valor abaixo.'}</div>
      <IncomeForm
        form={form}
        setForm={setForm}
        onCancel={onCancel}
        onSubmit={() => {
          const read = readDraft(form);
          if ('error' in read) return onError(read.error);
          onError(null);
          void onRun(() => api.saveIncome(registered?.id ?? null, read.value));
        }}
      >
        {registered && (
          <Button variant="link" onClick={() => void askConfirm({ message: `Excluir a renda “${registered.name}” e tirar esse valor da previsão?`, action: 'Excluir', danger: true }).then((ok) => void (ok && onRun(() => api.deleteIncome(registered.id))))}>
            Excluir renda cadastrada
          </Button>
        )}
        <Button variant="link" data-tip="Sai desta lista e do calendário" onClick={onRemove}>Não é recorrente</Button>
      </IncomeForm>
    </>
  );
}

/** What was taken out of the list with "Não é recorrente", with a way back after the "Desfazer" notice is gone. */
function IgnoredList({ hidden, onRestore }: { hidden: boolean; onRestore: (key: string) => Promise<void> }) {
  const list = useLoad(() => api.ignoredRecurring(), []);
  if (!list.data) return <Loading error={list.error} />;
  if (list.data.items.length === 0) return <div class="empty">Nada foi tirado da lista.</div>;
  return (
    <ul class="rows">
      {list.data.items.map((r) => (
        <li key={rowId(r)}>
          <span class="grow clip">{r.name} <span class="muted">todo dia {r.dayOfMonth}</span></span>
          <strong class="money">{brl(r.amount, hidden)}</strong>
          <Button variant="link" onClick={() => void onRestore(r.key).then(() => list.reload())}>Voltar para a lista</Button>
        </li>
      ))}
    </ul>
  );
}
