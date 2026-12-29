import { Info } from './Info.tsx';
import { useState } from 'preact/hooks';
import { api } from './api.ts';
import type { DetectedLoan, InstallmentStatus, LoanView } from './api.ts';
import { brl, dayMonth, localDay, parseBrl, percent } from './format.ts';
import { useLoad } from './hooks.ts';
import { DATA_START } from './month-range.ts';
import { invalidateData } from './invalidate.ts';
import { accountLabel } from './names.ts';
import { IconButton, ListIcon, TrashIcon } from './icons.tsx';
import { Select } from './Select.tsx';

const STATUS: Record<InstallmentStatus, { label: string; badge: string }> = {
  paid: { label: 'paga', badge: 'badge good' },
  due: { label: 'vence', badge: 'badge warn' },
  late: { label: 'atrasada', badge: 'badge bad' },
  future: { label: 'a vencer', badge: 'badge muted' },
};

interface Draft {
  name: string;
  accountId: string;
  principal: string;
  total: string;
  installments: string;
  firstDue: string;
  takenOn: string;
}

const blank = (today: string): Draft => ({ name: '', accountId: '', principal: '', total: '', installments: '', firstDue: '', takenOn: today });

/** Cents as the form takes them: 300000 -> "3000,00". */
const plain = (cents: number): string => `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`;

/** The installment the form shows as a hint: the total split in whole cents, the first ones taking the extra cent. */
const installmentHint = (total: number, count: number): string => {
  const base = Math.floor(total / count);
  return total % count === 0 ? brl(base) : `${brl(base + 1)} (as últimas ${brl(base)})`;
};

/**
 * Personal loans paid in monthly debits. The owner registers the loan and the app matches each installment to a debit on the account
 * and the cash to a credit. Neither counts as income or spending: the cash that was spent is counted where it went, and the interest is
 * inside the installments. When the bank reports the contract (Open Finance through Pluggy), its settle value and paid installments
 * replace the app's own count, and contracts not registered yet are offered for registration.
 */
export function LoansPanel({ hidden, now }: { hidden: boolean; now: Date }) {
  const loans = useLoad(() => api.loans(), []);
  const accounts = useLoad(() => api.accounts(), []);
  const [form, setForm] = useState<Draft | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const today = localDay(now.toISOString());
  const bank = (accounts.data?.items ?? []).filter((a) => a.kind !== 'credit_card');
  const items = loans.data?.items ?? [];
  const detected = loans.data?.detected ?? [];
  const nameOf = (l: LoanView) => {
    const a = bank.find((x) => x.id === l.accountId);
    return a ? accountLabel(a) : l.accountName;
  };

  const principal = form ? parseBrl(form.principal) : null;
  const total = form ? parseBrl(form.total) : null;
  const count = form ? Number(form.installments) : NaN;
  const countOk = Number.isInteger(count) && count >= 1 && count <= 120;
  const chosen = form ? form.accountId || bank[0]?.id || '' : '';
  const ready = form !== null && form.name.trim() !== '' && chosen !== '' && principal !== null && total !== null && total >= principal && countOk && form.firstDue !== '' && form.takenOn !== '';

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setMessage(null);
    try {
      await work();
      setForm(null);
      loans.reload();
      // The installments and the cash received leave spending and income, so every screen reloads.
      invalidateData();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setBusy(false);
    }
  };
  const submit = () => {
    if (!form || !ready) return;
    void run(() => api.createLoan({ name: form.name.trim(), accountId: chosen, principal: principal!, total: total!, installments: count, firstDue: form.firstDue, takenOn: form.takenOn }));
  };
  const fill = (d: DetectedLoan) => {
    const g = d.suggested;
    setOpenId(null);
    setForm({ name: g.name, accountId: g.accountId ?? '', principal: plain(g.principal), total: plain(g.total), installments: String(g.installments), firstDue: g.firstDue, takenOn: g.takenOn });
  };
  const set = (patch: Partial<Draft>) => form && setForm({ ...form, ...patch });
  const input = (e: Event) => (e.currentTarget as HTMLInputElement).value;

  return (
    <div class="panel">
      <div class="panel-head">
        <h3 class="card-title">Empréstimos</h3>
        <span class="icon-row">
          <Info label="Sobre os empréstimos" tip={'Cadastre um empréstimo pago em débitos mensais na conta.\nQuando o banco informa o contrato (pelo Pluggy), o saldo para quitar e as parcelas pagas vêm dele.\nO app reconhece o dinheiro que entrou e cada parcela debitada, e nenhum dos dois conta como receita ou gasto: o juros já está dentro das parcelas.\nAs parcelas que faltam aparecem no Mês em curso e no Calendário.'} />
          <button class="chip" onClick={() => setForm(blank(today))}>+ Novo empréstimo</button>
        </span>
      </div>
      {items.length === 0 && detected.length === 0 && !form && <div class="empty">Nenhum empréstimo cadastrado.</div>}
      {items.length > 0 && (
        <ul class="rows tall">
          {items.map((l) => (
            <li key={l.id} class="recurring-row">
              <div class="grow">
                <div class="clip">
                  {l.name} <span class="muted">{nameOf(l)}</span> {l.next?.late && <span class="badge bad">atrasado</span>}
                </div>
                <div class="muted">
                  {l.paidCount} de {l.installments} pagas · {l.next ? `próxima ${dayMonth(l.next.day)}, ${brl(l.next.amount, hidden)}` : 'quitado'} · {l.bank?.outstanding != null ? `para quitar ${brl(l.bank.outstanding, hidden)}` : `falta ${brl(l.remaining, hidden)}`} · juros {brl(l.interest, hidden)}
                </div>
                {l.bank && (
                  <div class="muted">
                    Dados do banco{l.bank.updatedOn ? ` em ${dayMonth(l.bank.updatedOn)}` : ''}{l.bank.cet !== null ? ` · custo efetivo ${percent(l.bank.cet)} ao ano` : ''}{l.bank.pastDue ? ` · ${l.bank.pastDue} em atraso` : ''}
                  </div>
                )}
                <div class="muted">{l.proceeds ? `Dinheiro recebido em ${dayMonth(l.proceeds.day)}` : 'Dinheiro recebido ainda não identificado na conta'}</div>
              </div>
              <button type="button" class={openId === l.id ? 'icon-btn sm on' : 'icon-btn sm'} aria-label="Parcelas" data-tip="Parcelas" aria-expanded={openId === l.id} onClick={() => setOpenId(openId === l.id ? null : l.id)}>
                <ListIcon />
              </button>
              <IconButton label="Remover empréstimo" onClick={() => window.confirm(`Remover o empréstimo “${l.name}”? Os débitos e o dinheiro recebido voltam a contar como gasto e receita.`) && void run(() => api.deleteLoan(l.id))}>
                <TrashIcon />
              </IconButton>
              {openId === l.id && (
                <ul class="rows recurring-edit">
                  {l.schedule.map((s) => (
                    <li key={s.number}>
                      <span class="grow">
                        {s.number}/{l.installments} · {dayMonth(s.day)}
                      </span>
                      <span>{brl(s.amount, hidden)}</span>
                      <span class={STATUS[s.status].badge}>{STATUS[s.status].label}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {detected.length > 0 && !form && (
        <ul class="rows tall">
          {detected.map((d) => (
            <li key={d.key} class="recurring-row">
              <div class="grow">
                <div class="clip">
                  {d.institution} <span class="muted">{d.productName}</span> <span class="badge muted">não cadastrado</span>
                </div>
                <div class="muted">
                  O banco informa {d.paid ?? 0} de {d.installments} parcelas pagas · para quitar {brl(d.outstanding, hidden)}{d.nextAmount !== null ? ` · parcela de ${brl(d.nextAmount, hidden)}` : ''}
                </div>
              </div>
              <button class="small" onClick={() => fill(d)}>Cadastrar</button>
            </li>
          ))}
        </ul>
      )}
      {form && (
        <form
          class="loan-form"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div class="loan-grid">
            <label class="field wide">
              <span class="muted">Nome</span>
              <input aria-label="Nome do empréstimo" placeholder="Ex.: Reforma" value={form.name} maxLength={60} onInput={(e) => set({ name: input(e) })} />
            </label>
            <div class="field wide">
              <span class="muted">Conta onde o dinheiro entrou e as parcelas saem</span>
              <Select ariaLabel="Conta onde o dinheiro entrou e as parcelas saem" value={chosen} onChange={(accountId) => set({ accountId })} options={bank.map((a) => ({ value: a.id, label: accountLabel(a), group: a.institution }))} />
            </div>
            <label class="field">
              <span class="muted">Valor recebido</span>
              <input aria-label="Valor recebido" inputMode="decimal" placeholder="3000,00" value={form.principal} onInput={(e) => set({ principal: input(e) })} />
            </label>
            <label class="field">
              <span class="muted">Total a pagar</span>
              <input aria-label="Total a pagar" inputMode="decimal" placeholder="3250,00" value={form.total} onInput={(e) => set({ total: input(e) })} />
            </label>
            <label class="field">
              <span class="muted">Parcelas</span>
              <input aria-label="Número de parcelas" type="number" min="1" max="120" placeholder="6" value={form.installments} onInput={(e) => set({ installments: input(e) })} />
            </label>
            <label class="field">
              <span class="muted">Primeiro vencimento</span>
              <input type="date" aria-label="Primeiro vencimento" value={form.firstDue} onInput={(e) => set({ firstDue: input(e) })} />
            </label>
            <label class="field">
              <span class="muted">Dia em que o dinheiro entrou</span>
              <input type="date" aria-label="Dia em que o dinheiro entrou" value={form.takenOn} max={today} min={DATA_START} onInput={(e) => set({ takenOn: input(e) })} />
            </label>
          </div>
          {(total !== null && countOk) || (principal !== null && total !== null && total >= principal) ? (
            <div class="muted loan-hints">
              {total !== null && countOk && <span>Parcela de {installmentHint(total, count)}.</span>}
              {principal !== null && total !== null && total >= principal && <span> Juros dentro das parcelas: {brl(total - principal)}.</span>}
            </div>
          ) : null}
          {principal !== null && total !== null && total < principal && <div class="error">O total a pagar não pode ser menor que o valor recebido.</div>}
          {message && <div class="error">{message}</div>}
          <div class="loan-actions">
            <button type="button" class="link" onClick={() => setForm(null)}>Cancelar</button>
            <button class="primary" disabled={busy || !ready}>Salvar</button>
          </div>
        </form>
      )}
      {message && !form && <div class="error">{message}</div>}
    </div>
  );
}
