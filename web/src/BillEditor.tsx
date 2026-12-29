import { useState } from 'preact/hooks';
import { DateField } from './DateField.tsx';
import { Button, Field } from './ds.tsx';
import { api } from './api.ts';
import type { Cycle } from './api.ts';
import { parseBrl } from './format.ts';
import { Select } from './Select.tsx';

const toCents = (text: string): number | null => parseBrl(text, { allowZero: true });
const toText = (cents: number | null): string => (cents === null ? '' : (cents / 100).toFixed(2).replace('.', ','));

/** Changes one closed card bill: total, closing day, due day, and whether it is paid. What is left alone keeps following the issuer and the app. */
export function BillEditor({ accountId, cycle, onDone }: { accountId: string; cycle: Cycle; onDone: () => void }) {
  const [total, setTotal] = useState(toText(cycle.billTotal));
  const [closing, setClosing] = useState(cycle.to);
  const [due, setDue] = useState(cycle.dueDate);
  const [status, setStatus] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cents = toCents(total);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(() =>
      api.editBill(accountId, cycle.key, {
        // Only what was changed is sent; a field left as it was keeps following the issuer.
        ...(cents !== null && cents !== cycle.billTotal ? { total: cents } : {}),
        ...(closing !== cycle.to ? { closingDate: closing } : {}),
        ...(due !== cycle.dueDate ? { dueDate: due } : {}),
        ...(status !== '' ? { status: status === 'auto' ? null : (status as 'paid' | 'unpaid') } : {}),
      }),
    );
  const changed = (cents !== null && cents !== cycle.billTotal) || closing !== cycle.to || due !== cycle.dueDate || status !== '';
  return (
    <div class="bill-editor">
      <div class="correct">
        <Field label="Total da fatura (R$)">
          <input inputMode="decimal" aria-label="Total da fatura" value={total} onInput={(e) => setTotal((e.currentTarget as HTMLInputElement).value)} />
        </Field>
        <Field label="Fechamento">
          <DateField label="Fechamento" value={closing} onChange={setClosing} />
        </Field>
        <Field label="Vencimento">
          <DateField label="Vencimento" value={due} onChange={setDue} />
        </Field>
        <Field label={`Pagamento${cycle.edited?.status ? ' (definido por você)' : ''}`} group>
          <Select
            ariaLabel="Pagamento da fatura"
            value={status}
            onChange={setStatus}
            emptyLabel="Como está"
            options={[{ value: 'paid', label: 'Paga' }, { value: 'unpaid', label: 'Não paga' }, { value: 'auto', label: 'Deixar o app decidir' }]}
          />
        </Field>
      </div>
      <div class="links">
        <Button variant="primary" size="sm" disabled={busy || !changed || (total.trim() !== '' && cents === null)} onClick={() => void save()}>
          Salvar
        </Button>
        {cycle.edited && (
          <Button variant="link" disabled={busy} onClick={() => void run(() => api.editBill(accountId, cycle.key, { reset: true }))}>
            Desfazer minhas edições
          </Button>
        )}
      </div>
      {error && <div class="error" role="alert">{error}</div>}
    </div>
  );
}
