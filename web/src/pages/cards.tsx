import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { CheckIcon, EyeOffIcon, IconButton, ListIcon, PencilIcon, PlusIcon, SparkIcon, UndoIcon, XIcon } from '../icons.tsx';
import { api, type BillCheckView, type CardsView } from '../api.ts';
import { gapShort, gapText, monthSpan } from '../bill-check.ts';
import { Bars, Meter, StackedBars, usageColor } from '../charts.tsx';
import { brl, count, dayMonth, localDay, monthLong, monthName, percent, plural } from '../format.ts';
import { cardName } from '../names.ts';
import { useLoad, useStoredFlag } from '../hooks.ts';
import { navigate, patchParams, type Route } from '../router.ts';
import { Button, Chip } from '../ds.tsx';
import { Info } from '../Info.tsx';
import { paidNotes, SETTLE_LABEL, SETTLE_VALUE, statusCell, totalCell, type CellNote } from '../bill-history.ts';
import { ManualForm } from '../ManualForm.tsx';
import { MonthBars, PurchaseCard } from '../installments.tsx';
import { Go, Loading, ScrollX, StatusBadge } from '../ui.tsx';
import { Select } from '../Select.tsx';
import { BillEditor } from '../BillEditor.tsx';
import { BillImportPanel } from '../BillImport.tsx';
import { IncomePanel } from '../IncomePanel.tsx';
import { choiceOf, CURRENT_CYCLE, CURRENT_TIP, currentLabel, cycleCaption, cycleOption, OPEN_TIP, otherCycles, resolveCycle } from './page-logic.ts';
import { patchParams as openParams } from '../router.ts';

const brlText = (cents: number) => `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`;
const fullDay = (day: string) => `${dayMonth(day)}/${day.slice(0, 4)}`;

/** Ignores or restores several records, one call each. */
async function setIgnoredAll(records: Array<{ transactionId: string }>, ignored: boolean) {
  for (const r of records) await api.setIgnored(r.transactionId, ignored);
}

/** Moves the charges to their new bills, one call per destination bill so a bill never ends up half moved. */
async function moveAll(moves: Array<{ transactionId: string; toCycleKey: string }>) {
  const byBill = new Map<string, string[]>();
  for (const m of moves) byBill.set(m.toCycleKey, [...(byBill.get(m.toCycleKey) ?? []), m.transactionId]);
  for (const [cycleKey, ids] of byBill) await api.bulkEdit(ids, { cycleKey });
}

type CheckItem = BillCheckView['items'][number];

/** Bank, app and difference of one bill as a small table: the amounts stay whole on a narrow screen, and the difference is written out. */
function BillFacts({ item, hidden }: { item: CheckItem; hidden: boolean }) {
  return (
    <div class="bill-facts">
      <div>
        <span class="muted">Banco</span>
        <strong>{brl(item.billTotal, hidden)}</strong>
      </div>
      <div>
        <span class="muted">App</span>
        <strong>{brl(item.ours, hidden)}</strong>
      </div>
      <div>
        <span class="muted">Diferença</span>
        <strong class={item.gap > 0 ? 'bad-text' : ''}>{gapShort(item.gap, hidden)}</strong>
      </div>
    </div>
  );
}

/** Clock face for "Histórico" (the icon set has none). */
const ClockIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);

/** A short flag on a card with the long explanation in its "i". */
function Flag({ tone, text, tip }: { tone: 'warn' | 'bad' | 'info'; text: string; tip: string }) {
  return (
    <div class={`badge ${tone} flag`}>
      {text} <Info tip={tip} label="Sobre este aviso" />
    </div>
  );
}

/**
 * One section of "Conferir". With nothing in it the section is one line (title, "nenhum", the "i") instead of a card with an empty message.
 */
function CheckSection({ title, total, none, info, children }: { title: string; total: number; none: string; info: string; children: ComponentChildren }) {
  if (total === 0) {
    return (
      <div class="check-none">
        <span class="card-title">{title}</span>
        <span class="muted clip">{none}</span>
        <Info tip={info} label={`Sobre: ${title}`} />
      </div>
    );
  }
  return (
    <section class="panel">
      <div class="panel-head">
        <h2 class="card-title">{title} ({count(total)})</h2>
        <Info tip={info} label={`Sobre: ${title}`} />
      </div>
      {children}
    </section>
  );
}

const cardLabel = (x: { institution: string; last4: string | null }) => `${x.institution}${x.last4 ? ` •••• ${x.last4}` : ''}`;

/** Closed bills whose published total differs from what the app adds up, each with the likeliest cause and a way to fix it. */
function CheckTab({ hidden, now }: { hidden: boolean; now: Date }) {
  const [manual, setManual] = useState<string | null>(null);
  const check = useLoad(() => api.billCheck(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // What the owner just did, with a way back: the row leaves the list, so without this nothing says it worked.
  const [notice, setNotice] = useState<{ text: string; undo: () => Promise<unknown>; open?: string } | null>(null);
  const apply = async (key: string, work: () => Promise<unknown>, done?: { text: string; undo: () => Promise<unknown> }) => {
    setBusy(key);
    setMessage(null);
    setNotice(null);
    try {
      await work();
      if (done) setNotice(done);
      check.reload();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível aplicar.');
    } finally {
      setBusy(null);
    }
  };
  if (!check.data) return <Loading error={check.error} />;
  const { items, runs, dismissed, setAside, duplicatePayments } = check.data;
  const ref = (i: CheckItem) => ({ accountId: i.accountId, cycleKey: i.cycleKey });
  const dismiss = (key: string, list: CheckItem[], text: string) => void apply(key, () => api.dismissBills(list.map(ref), true), { text, undo: () => api.dismissBills(list.map(ref), false) });
  // An old paid bill is history; one with an ignored record to put back is worth seeing at any age.
  const recent = items.filter((i) => !i.old);
  const old = items.filter((i) => i.old);
  const row = (item: CheckItem) => {
    const key = `${item.accountId}|${item.cycleKey}`;
    const s = item.suggestion;
    return (
      <li key={key} class="suggestion">
        <div class="grow">
          <div>
            {cardLabel(item)} · vence {fullDay(item.dueDate)} <span class="muted">({dayMonth(item.from)} a {dayMonth(item.to)})</span>
          </div>
          <BillFacts item={item} hidden={hidden} />
          {s.kind === 'move' && (
            <ul class="rows">
              {s.moves.map((m) => (
                <li key={m.transactionId}>
                  <button class="legend-btn grow clip" data-tip={m.name ? `${m.name}\nBanco: ${m.description}` : undefined} onClick={() => patchParams({ tx: m.transactionId })}>
                    {fullDay(m.day)} · {m.name ?? m.description}
                  </button>
                  <span>{brl(m.amount, hidden)}</span>
                  <span class="muted">vai para a fatura de {monthName(m.toCycleKey)}</span>
                </li>
              ))}
            </ul>
          )}
          {s.kind === 'ignored' && (
            <>
              <div class="muted">O banco conta {s.records.length === 1 ? 'um lançamento' : `${s.records.length} lançamentos`} que você ignorou, e a soma ({brl(s.amount, hidden)}) é a diferença desta fatura. Restaure para ela fechar:</div>
              <ul class="rows">
                {s.records.map((r) => (
                  <li key={r.transactionId}>
                    <button class="legend-btn grow clip" data-tip={r.name ? `${r.name}\nBanco: ${r.description}` : undefined} onClick={() => patchParams({ tx: r.transactionId })}>
                      {fullDay(r.day)} · {r.name ?? r.description}
                    </button>
                    <span>{brl(r.amount, hidden)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {s.kind === 'missing' && s.unlisted && (
            <div class="muted">
              O banco cobra {brl(s.amount, hidden)} a mais, e o valor bate com {s.unlisted.length === 1 ? 'uma parcela que o banco não listou' : 'duas parcelas que o banco não listou'}:{' '}
              {s.unlisted.map((u) => `${u.number}/${u.total} de ${u.name ?? u.description}, que o app contou na fatura de ${monthName(u.cycleKey)}`).join(' e ')}. Confira se {s.unlisted.length === 1 ? 'ela foi cobrada' : 'elas foram cobradas'} nesta fatura antes de lançar a diferença.
            </div>
          )}
          {s.kind === 'missing' && !s.unlisted && <div class="muted">O banco cobra {brl(s.amount, hidden)} que nenhuma compra perto do fechamento explica. Provavelmente uma compra, juros ou IOF que não chegaram: use “Lançar a diferença”.</div>}
          {s.kind === 'extra' && <div class="muted">O app soma {brl(s.amount, hidden)} a mais do que o banco cobrou e nenhuma compra perto do fechamento explica. Pode ser uma pendente que o banco nunca lançou: abra a compra suspeita e ignore ou mude o status. Se não achar, use “Lançar a diferença” para registrar um crédito de ajuste.</div>}
        </div>
        <div class="actions">
          <IconButton label="Perguntar à IA" onClick={() => navigate('chat', { q: `A fatura do ${item.institution}${item.last4 ? ` final ${item.last4}` : ''} com vencimento em ${item.dueDate} veio ${brlText(item.billTotal)} no banco e o app soma ${brlText(item.ours)} (período ${item.from} a ${item.to}). O que pode explicar a diferença de ${brlText(item.gap)}? Consulte as transações do período e as parcelas.` })}>
            <SparkIcon />
          </IconButton>
          {/* A bill larger than the app's sum is fixed by an adjustment charge, a smaller one by an adjustment credit. */}
          {(s.kind === 'missing' || s.kind === 'extra') && (
            <IconButton label="Lançar a diferença" onClick={() => (item.old && !window.confirm('Esta fatura é antiga e já foi paga. Lançar a diferença cria um lançamento de ajuste nela. Continuar?') ? undefined : setManual(manual === key ? null : key))}>
              <PlusIcon />
            </IconButton>
          )}
          {s.kind === 'ignored' && (
            <Button size="sm" variant="primary" disabled={busy === key} onClick={() => void apply(key, () => setIgnoredAll(s.records, false), { text: 'Lançamentos restaurados. A fatura volta a ser conferida.', undo: () => setIgnoredAll(s.records, true) })}>
              {busy === key ? 'Restaurando...' : s.records.length === 1 ? 'Restaurar o lançamento' : `Restaurar os ${s.records.length} lançamentos`}
            </Button>
          )}
          <IconButton label="Ver compras" onClick={() => navigate('transactions', { accountId: item.accountId, cycle: item.cycleKey })}>
            <ListIcon />
          </IconButton>
          <IconButton label="Dispensar: tira esta fatura da conferência (dá para voltar em Dispensadas)" disabled={busy === key} onClick={() => dismiss(key, [item], 'Fatura dispensada.')}>
            <XIcon />
          </IconButton>
        </div>
        {manual === key && (
          <div class="grow" style={{ flexBasis: '100%', minWidth: 0 }}>
            <ManualForm
              now={now}
              initial={{ accountId: item.accountId, day: item.to, amount: -item.gap, description: 'Ajuste de fatura', category: '' }}
              onCancel={() => setManual(null)}
              onSaved={(id) => {
                setManual(null);
                setMessage(null);
                setNotice({ text: `Ajuste de ${brl(Math.abs(item.gap), hidden)} lançado na fatura de ${monthName(item.cycleKey)}.`, open: id, undo: () => api.deleteManual(id) });
                check.reload();
              }}
            />
          </div>
        )}
        {s.kind === 'move' && (
          <button class="primary small" disabled={busy === key} onClick={() => void apply(key, () => moveAll(s.moves))}>
            {busy === key ? 'Movendo...' : s.moves.length === 1 ? 'Mover a compra' : `Mover ${s.moves.length} compras`}
          </button>
        )}
      </li>
    );
  };
  return (
    <>
      <BillImportPanel hidden={hidden} />
      <div class="check-none">
        <h2 class="section-title">Conferência das faturas</h2>
        <Info
          label="Como funciona a conferência"
          tip={'Compara o total de cada fatura fechada que o banco publicou com a soma das compras da fatura.\nQuando uma compra perto do fechamento explica a diferença dos dois lados, a sugestão é movê-la para a fatura vizinha.\nO que nenhuma compra explica é algo que o banco não mandou (use "Lançar a diferença") ou que ele não cobra (ignore a transação).\nUma fatura que você sabe que está fora do lugar pode ser dispensada.'}
        />
      </div>
      {message && <div class="error">{message}</div>}
      {notice && (
        <div class="note">
          {notice.text}{' '}
          {notice.open && (
            <button class="link" onClick={() => patchParams({ tx: notice.open })}>
              Ver lançamento
            </button>
          )}{' '}
          <button class="link" onClick={() => { const undo = notice.undo; setNotice(null); void apply('undo', undo); }}>
            Desfazer
          </button>
        </div>
      )}
      <CheckSection
        title="Faturas que não fecham"
        total={recent.length + runs.length}
        none={old.length > 0 ? 'nenhuma recente' : 'todas batem com as compras'}
        info="Faturas fechadas em que o total do banco é diferente da soma das compras do app, cada uma com a causa mais provável e um jeito de corrigir."
      >
        <ul class="check-grid">
          {recent.map((item) => row(item))}
          {runs.map((run) => {
            const key = `${run.accountId}|run|${run.toKey}`;
            const span = monthSpan(run.fromKey, run.toKey);
            return (
              <li key={key} class="suggestion">
                <div class="grow">
                  <div>
                    {cardLabel(run)} · {count(run.bills.length)} faturas, {span}
                  </div>
                  <div class="muted">
                    O banco não enviou as compras de {span}: publicou o total de cada fatura ({brl(run.billTotal, hidden)}), mas o app só soma {brl(run.ours, hidden)} nelas, {gapText(run.gap, hidden)}. Lançar a diferença mês a mês não resolve. Se esse histórico não importa, dispense; as faturas novas continuam sendo conferidas.
                  </div>
                  <details>
                    <summary class="muted">Ver as {run.bills.length} faturas</summary>
                    <ul class="rows tall">
                      {run.bills.map((b) => (
                        <li key={b.cycleKey}>
                          <div class="grow">
                            <div>vence {fullDay(b.dueDate)}</div>
                            <BillFacts item={b} hidden={hidden} />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </details>
                </div>
                <div class="actions">
                  <IconButton label="Ver compras" onClick={() => navigate('transactions', { accountId: run.accountId, cycle: run.toKey })}>
                    <ListIcon />
                  </IconButton>
                  <IconButton label={`Dispensar as ${run.bills.length} faturas: tira da conferência (dá para voltar em Dispensadas)`} disabled={busy === key} onClick={() => dismiss(key, run.bills, `${run.bills.length} faturas dispensadas.`)}>
                    <XIcon />
                  </IconButton>
                </div>
              </li>
            );
          })}
        </ul>
      </CheckSection>
      <CheckSection
        title="Pagamentos de fatura repetidos"
        total={duplicatePayments.length}
        none="nenhum"
        info="O banco lista o mesmo pagamento mais de uma vez (a cópia pendente e a lançada, ou dois textos para um pagamento só). Os totais da fatura já contam uma vez; ignore as cópias para a lista também mostrar uma."
      >
        <ul class="check-grid">
          {duplicatePayments.map((g) => (
            <li key={g.members.map((m) => m.id).join('|')} class="suggestion">
              <div class="grow">
                <div>
                  {g.institution}
                  {g.last4 ? ` •••• ${g.last4}` : ''} · {brl(g.amount, hidden)}
                </div>
                <ul class="rows">
                  {g.members.map((m) => (
                    <li key={m.id}>
                      <button class="legend-btn grow clip" data-tip={m.name ? `${m.name}\nBanco: ${m.description}` : undefined} onClick={() => patchParams({ tx: m.id })}>
                        {fullDay(m.day)} · {m.name ?? m.description} <span class="muted">({m.status === 'pending' ? 'pendente' : 'lançada'})</span>
                      </button>
                      <IconButton label="Ignorar esta cópia" disabled={busy === m.id} onClick={() => void apply(m.id, () => api.setIgnored(m.id, true))}>
                        <EyeOffIcon />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ul>
      </CheckSection>
      <CheckSection
        title="Pendentes fora dos totais"
        total={setAside.length}
        none="nenhuma"
        info="Pendentes antigas em conta que só uma fonte vê ficam fora dos totais. Se alguma for real, marque como lançada aqui (ela volta para os totais) ou abra para ver os detalhes."
      >
        <ul class="rows">
          {setAside.map((t) => (
            <li key={t.id}>
              <button class="legend-btn grow clip" data-tip={t.name ? `${t.name}\nBanco: ${t.description}` : undefined} onClick={() => patchParams({ tx: t.id })}>
                {fullDay(t.day)} · {t.name ?? t.description} <span class="muted">({t.institution}{t.last4 ? ` ${t.last4}` : ''})</span>
              </button>
              <span>{brl(t.amount, hidden)}</span>
              <IconButton label="Marcar como lançada: volta para os totais" disabled={busy === t.id} onClick={() => void apply(t.id, () => api.setStatus(t.id, 'posted'))}>
                <CheckIcon />
              </IconButton>
            </li>
          ))}
        </ul>
      </CheckSection>
      {(old.length > 0 || dismissed.length > 0) && (
        <section class="panel check-extras">
          {old.length > 0 && (
            <details>
              <summary>Faturas antigas já pagas <span class="badge muted">{count(old.length)}</span></summary>
              <div class="actions">
                <Button size="sm" disabled={busy === 'old'} onClick={() => dismiss('old', old, `${old.length} faturas antigas dispensadas.`)}>
                  Dispensar as antigas
                </Button>
              </div>
              <ul class="check-grid">{old.map((item) => row(item))}</ul>
            </details>
          )}
          {dismissed.length > 0 && (
            <details>
              <summary>Dispensadas <span class="badge muted">{count(dismissed.length)}</span></summary>
              <ul class="mini-grid wide">
                {dismissed.map((item) => {
                  const key = `${item.accountId}|${item.cycleKey}`;
                  return (
                    <li key={key}>
                      <div class="grow">
                        <div>
                          {cardLabel(item)} · vence {fullDay(item.dueDate)}
                        </div>
                        <div class="muted">{gapText(item.gap, hidden)}</div>
                      </div>
                      <IconButton label="Voltar a conferir" disabled={busy === key} onClick={() => void apply(key, () => api.dismissBills([ref(item)], false))}>
                        <UndoIcon />
                      </IconButton>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </section>
      )}
    </>
  );
}

function History({ accountId, hidden }: { accountId: string; hidden: boolean }) {
  const { data, error, reload } = useLoad(() => api.cycles(accountId), [accountId]);
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const settle = async (key: string, settled: boolean | null) => {
    setMessage(null);
    try {
      await api.setCycleSettled(accountId, key, settled);
      reload();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Não foi possível salvar.');
    }
  };
  if (!data) return <Loading error={error} />;
  // A bill of zero with nothing in it (a card that was never used) is noise: the count says how many are left out.
  const cycles = data.cycles.filter((c) => !(c.status === 'empty' && c.charges === 0 && c.credits === 0));
  const hiddenCount = data.cycles.length - cycles.length;
  // Each cell keeps a few words and the figures on one line; the long explanation is in the "i" (Info), and the actions stay as buttons.
  return (
    <>
    {message && <div class="error">{message}</div>}
    {hiddenCount > 0 && <div class="muted">{count(hiddenCount)} {plural(hiddenCount, 'fatura vazia', 'faturas vazias')} (sem compras e de valor zero) não {hiddenCount === 1 ? 'aparece' : 'aparecem'} aqui.</div>}
    <ScrollX stickyFirst minWidth={620} fade="var(--card)">
    <table class="table history">
      <thead>
        <tr>
          <th>Vencimento</th>
          <th>Período</th>
          <th>Fatura</th>
          <th>Paga</th>
          <th>Situação</th>
          <th><span class="sr-only">Ações</span></th>
        </tr>
      </thead>
      <tbody>
        {cycles.flatMap((c) => {
          const total = totalCell(c, hidden);
          const status = statusCell(c, hidden);
          return [
          <tr key={c.key}>
            <td class="num">
              <Go page="transactions" params={{ accountId, cycle: c.key }}>
                {fullDay(c.dueDate)}
              </Go>
            </td>
            <td class="num">
              {dayMonth(c.from)} a {dayMonth(c.to)}
            </td>
            <td class="num">
              <CellLine note={total} plain />
            </td>
            <td class="num">
              {c.billTotal === null ? '' : brl(c.paid, hidden)}
              {paidNotes(c, hidden).map((note) => (
                <div key={note.text}>
                  <CellLine note={note} />
                </div>
              ))}
            </td>
            <td>
              <div class="cell-line">
                <StatusBadge status={c.status} />
                {status.notes.map((note) => (
                  <CellLine key={note.text ?? note.tip} note={note} />
                ))}
              </div>
              {status.actions.length > 0 && (
                <div class="cell-actions">
                  {status.actions.map((action) => (
                    <Button key={action} size="sm" onClick={() => void settle(c.key, SETTLE_VALUE[action])}>
                      {SETTLE_LABEL[action]}
                    </Button>
                  ))}
                </div>
              )}
            </td>
            <td>
              {c.status !== 'open' && (
                <Button size="sm" variant="ghost" aria-expanded={editing === c.key} onClick={() => setEditing(editing === c.key ? null : c.key)}>
                  {editing === c.key ? 'Fechar' : 'Editar'}
                </Button>
              )}
            </td>
          </tr>,
          ...(editing === c.key
            ? [
                <tr key={`${c.key}-edit`}>
                  <td colSpan={6}>
                    <BillEditor accountId={accountId} cycle={c} onDone={() => { setEditing(null); reload(); }} />
                  </td>
                </tr>,
              ]
            : []),
          ];
        })}
      </tbody>
    </table>
    </ScrollX>
    </>
  );
}

/** A few words of a table cell, kept on one line, with the "i" that holds the long explanation. */
function CellLine({ note, plain = false }: { note: CellNote; /** The figure of the cell itself, in the normal text colour. */ plain?: boolean }) {
  if (note.text === null) return note.tip ? <Info tip={note.tip} /> : null;
  return (
    <span class={note.bad ? 'nowrap bad-text' : plain ? 'nowrap' : 'nowrap muted'}>
      {note.text}
      {note.tip && (
        <>
          {' '}
          <Info tip={note.tip} />
        </>
      )}
    </span>
  );
}

/** Limit still free on a card: what the issuer reports, else the limit minus the balance owed. The same rule on every screen. */
const availableOf = (c: { creditLimit: number | null; availableLimit: number | null; balance: number }): number => c.availableLimit ?? (c.creditLimit ?? 0) - c.balance;

/** One row per limit: cards that share a limit count once, and the bar fills with what is used, as the numbers say. */
type OwedInput = { limitGroupId: string | null; balance: number; outstanding: number; futureInstallments: number; posted: number; plannedInstallments: number; cycle: { status: string } | null };
// Same rule as the data health panel (a few cents or 2% of rounding on the issuer's side do not count). A card on a shared
// limit is left out because the balance is reported for the whole group.
const OWED_TOLERANCE = { cents: 1000, share: 0.02 };
/** What the app adds up for a card, when it is more than the balance the issuer reports; null otherwise. */
function owedAboveIssuer(c: OwedInput): number | null {
  if (c.limitGroupId !== null || c.cycle === null) return null;
  const owed = c.outstanding + c.futureInstallments + (c.cycle.status === 'open' ? c.posted + c.plannedInstallments : 0);
  return owed > c.balance + Math.max(OWED_TOLERANCE.cents, c.balance * OWED_TOLERANCE.share) ? owed : null;
}

function limitRows(data: CardsView): Array<{ key: string; name: string; shared: boolean; limit: number; used: number }> {
  const label = (id: string) => { const c = data.cards.find((x) => x.id === id); return c ? `${cardName(c.institution, c.name)}${c.last4 ? ` •••• ${c.last4}` : ''}` : id; };
  const groups = data.limitGroups.map((g) => ({ key: g.id, name: g.cardIds.map(label).join(' + '), shared: g.cardIds.length > 1, limit: g.creditLimit, used: g.used }));
  const singles = data.cards.filter((c) => c.creditLimit !== null && !data.limitGroups.some((g) => g.cardIds.includes(c.id))).map((c) => ({ key: c.id, name: label(c.id), shared: false, limit: c.creditLimit ?? 0, used: (c.creditLimit ?? 0) - availableOf(c) }));
  return [...groups, ...singles];
}

function CardBlock({ card, cycle, hidden, today }: { card: CardsView['cards'][number]; cycle: string; hidden: boolean; today: string }) {
  const [history, setHistory] = useState(false);
  const [editing, setEditing] = useState(false);
  const isOpen = cycle === 'open';
  const used = card.creditLimit ? 1 - availableOf(card) / card.creditLimit : 0;
  const c = card.cycle;
  const late = card.nextDueDate !== null && card.nextDueDate < today;
  const owed = isOpen ? owedAboveIssuer(card) : null;
  // A bill with no listed purchase would open an empty list, so the card says why there is nothing to see instead of offering it.
  const nothingListed = c !== null && c.charges === 0 && c.credits === 0;
  // With the history or the editor open the card takes the whole row: the table gets room, and the closed cards keep their buttons level.
  return (
    <section class={history || editing ? 'panel card-block expanded' : 'panel card-block'}>
      <div class="card-main">
      <div class="row-head">
        <h2 class="card-title">
          {cardName(card.institution, card.name)}
          {card.last4 ? ` •••• ${card.last4}` : ''}
        </h2>
        {c && <StatusBadge status={c.status} />}
      </div>
      {c ? (
        <>
          <div class={card.total === 0 ? 'big zero' : 'big'}>{brl(card.total, hidden)}</div>
          <div class="muted">
            Fatura de {dayMonth(c.from)} a {dayMonth(c.to)} · vence {fullDay(c.dueDate)}
            {card.estimated && (
              <>
                {' · '}
                <span class="nowrap">
                  estimado <Info tip="Saldo do emissor menos as parcelas de faturas futuras." label="Sobre o valor estimado" />
                </span>
              </>
            )}
          </div>
          <dl class="facts inline">
            <dt>Lançado na fatura</dt>
            <dd>{brl(card.posted, hidden)}</dd>
            {card.plannedInstallments > 0 && (
              <>
                <dt>Parcelas desta fatura ainda não listadas</dt>
                <dd>{brl(card.plannedInstallments, hidden)}</dd>
              </>
            )}
            {isOpen && card.futureInstallments > 0 && (
              <>
                <dt>Parcelas de faturas futuras</dt>
                <dd>{brl(card.futureInstallments, hidden)}</dd>
              </>
            )}
            {isOpen && (
              <>
                <dt>Saldo devedor no emissor</dt>
                <dd>{brl(card.balance, hidden)}</dd>
              </>
            )}
            {c.billTotal !== null && (
              <>
                <dt>Pago</dt>
                <dd>{brl(c.paid, hidden)}</dd>
                <dt>Falta pagar</dt>
                <dd class={c.outstanding > 0 ? 'bad-text' : ''}>{brl(c.outstanding, hidden)}</dd>
              </>
            )}
            {/* The card holds one minimum payment, the one of the bill due next: it says nothing about a paid bill or a later one. */}
            {card.minimumPayment !== null && card.minimumPayment > 0 && c.billTotal !== null && c.outstanding > 0 && card.nextDueDate === c.dueDate && (
              <>
                <dt>Pagamento mínimo</dt>
                <dd>{brl(card.minimumPayment, hidden)}</dd>
              </>
            )}
          </dl>
        </>
      ) : (
        <div class="muted">Este cartão não tem fatura com esse vencimento.</div>
      )}
      {c?.adjusted && (
        <Flag
          tone="info"
          text={c.adjusted.by === 'auto' ? `${brl(c.adjusted.amount, hidden)} rolou para a fatura seguinte` : `${brl(c.adjusted.amount, hidden)} não cobrado`}
          tip={c.adjusted.by === 'auto' ? `${brl(c.adjusted.amount, hidden)} desta fatura não foi pago e provavelmente rolou para a fatura seguinte; não conta de novo como devido.` : `${brl(c.adjusted.amount, hidden)} desta fatura não foi cobrado, então ela conta como paga.`}
        />
      )}
      {c?.latePaid && <Flag tone="warn" text={`Paga com atraso em ${dayMonth(c.latePaid.day)}`} tip={`${brl(c.latePaid.amount, hidden)} desta fatura foram pagos depois do fechamento da fatura seguinte.`} />}
      {c && c.overpaid > 0 && <Flag tone="warn" text={`Pago a mais: ${brl(c.overpaid, hidden)}`} tip="Os pagamentos desta janela passam do total da fatura. Pode ser pagamento em dobro, ou o pagamento atrasado de uma fatura anterior." />}
      {owed !== null && (
        <Flag
          tone="warn"
          text={`Saldo do emissor menor que a fatura: ${brl(card.balance, hidden)} contra ${brl(owed, hidden)}`}
          tip="O banco informa um saldo devedor menor que a soma de fatura aberta, faturas fechadas não pagas e parcelas futuras que o app calcula. Confira se há pagamento não reconhecido ou fatura publicada com valor errado."
        />
      )}
      {isOpen && card.creditLimit !== null && (
        <>
          <Meter fraction={used} color={usageColor(used)} />
          <div class="muted">
            Limite {brl(card.creditLimit, hidden)} · disponível {brl(availableOf(card), hidden)}
            {card.limitGroupId ? ' · limite compartilhado' : ''}
          </div>
        </>
      )}
      {/* Due date at the foot, then the buttons: icons with a tip, so every card has the same row. */}
      <div class="card-foot">
        {card.outstanding > 0 && (
          <div class={late ? 'badge bad' : 'badge warn'} data-tip={isOpen ? `Fatura fechada, a pagar: ${brl(card.outstanding, hidden)}` : undefined}>
            {isOpen ? `Fechada, a pagar ${brl(card.outstanding, hidden)} · ` : ''}
            {late ? 'venceu em' : 'vence'} {card.nextDueDate ? fullDay(card.nextDueDate) : ''}
          </div>
        )}
        <div class="card-actions">
          <button
            type="button"
            class="icon-btn sm"
            aria-label={nothingListed ? 'Sem compras nesta fatura' : 'Ver as transações desta fatura'}
            data-tip={nothingListed ? 'Sem compras nesta fatura' : 'Ver as transações desta fatura'}
            disabled={nothingListed}
            onClick={() => navigate('transactions', { accountId: card.id, cycle: c ? (cycle === 'open' ? 'open' : c.key) : undefined })}
          >
            <ListIcon />
            <span class="lbl">Transações</span>
          </button>
          {c && c.status !== 'open' && (
            <button type="button" class={editing ? 'icon-btn sm on' : 'icon-btn sm'} aria-label="Editar a fatura" data-tip="Editar a fatura" aria-expanded={editing} onClick={() => setEditing(!editing)}>
              <PencilIcon />
              <span class="lbl">Editar</span>
            </button>
          )}
          <button type="button" class={history ? 'icon-btn sm on' : 'icon-btn sm'} aria-label="Histórico de faturas deste cartão" data-tip="Histórico de faturas deste cartão" aria-expanded={history} onClick={() => setHistory(!history)}>
            <ClockIcon />
            <span class="lbl">Histórico</span>
          </button>
        </div>
      </div>
      </div>
      {(editing || history) && (
        <div class="card-detail">
          {editing && c && <BillEditor accountId={card.id} cycle={c} onDone={() => setEditing(false)} />}
          {history && <History accountId={card.id} hidden={hidden} />}
        </div>
      )}
    </section>
  );
}

function ForecastTab({ hidden, installments, route }: { hidden: boolean; installments: ReturnType<typeof useLoad<import('../api.ts').InstallmentsView>>; route: Route }) {
  const { data, error } = useLoad(() => api.forecast(), []);
  const [open, setOpen] = useState<string | null>(null);
  // The guess by average is off until asked for: only what is known (installments) and what repeats is counted.
  const [guess, setGuess] = useStoredFlag('gmf-forecast-average', false);
  if (!data) return <Loading error={error} />;
  const chosen = data.months.find((m) => m.key === open) ?? null;
  // The server works the totals out: `certain` is what is sure, `estimated` adds the average. The screen only picks one.
  const totalOf = (m: { certain: number; estimated: number }) => (guess ? m.estimated : m.certain);
  return (
    <>
      <div class="check-row">
        <label class="check">
          <input type="checkbox" checked={guess} onChange={(e) => setGuess((e.currentTarget as HTMLInputElement).checked)} />
          Incluir o gasto de costume
        </label>
        <Info label="Sobre o gasto de costume" tip="Soma a média do gasto de costume, fora do que já é certo ou se repete. É um chute: cai ou sobe conforme o seu mês." />
      </div>
      <div class="chart-row">
      <div class="panel chart-fit" style={{ '--cols': data.months.length }}>
        <div class="panel-head">
          <h3 class="card-title">Faturas estimadas por mês</h3>
          <Info label="Sobre o gráfico" tip={'Cada barra é o mês de vencimento. Clique em um mês para ver por cartão.\nO ponto (•) marca o mês em que algum cartão ainda não fechou.'} />
        </div>
        <StackedBars sizeKey="cards-forecast"
          compact
          hidden={hidden}
          height={170}
          valueOnSelected
          selected={open}
          onSelect={(k) => setOpen(open === k ? null : k)}
          data={data.months.map((m) => ({
            key: m.key,
            // Every bar carries its month; a dot marks a month some card has not closed yet.
            label: `${monthName(m.key).slice(0, 3)}${m.open ? '•' : ''}`,
            parts: [
              { value: m.installments, color: 'var(--good)', label: 'parcelas já compradas' },
              { value: m.recurring, color: 'var(--accent)', label: 'cobranças que se repetem' },
              { value: m.certain - m.installments - m.recurring, color: 'var(--muted)', label: 'já na fatura (compras lançadas ou fatura publicada)' },
              ...(guess ? [{ value: m.variable, color: 'var(--track)', label: 'gasto de costume (estimativa)' }] : []),
            ],
          }))}
        />
        <div class="legend">
          <span data-tip="Certo: vêm do plano de parcelas."><i style={{ background: 'var(--good)' }} /> parcelas</span>
          <span data-tip="Provável: cobranças que se repetem todo mês."><i style={{ background: 'var(--accent)' }} /> repetem</span>
          <span data-tip="Compras lançadas ou fatura publicada pelo banco."><i style={{ background: 'var(--muted)' }} /> já na fatura</span>
          {guess && <span data-tip="Chute pela média das últimas faturas."><i style={{ background: 'var(--track)' }} /> de costume</span>}
          {data.months.some((m) => m.open) && <span data-tip="O mês em que algum cartão ainda não fechou a fatura."><b>•</b> cartão sem fechar</span>}
        </div>
      </div>
      <div class="panel">
        <ScrollX stickyFirst minWidth={340}>
        <table class="table forecast">
          <thead>
            <tr>
              <th>Vencimento</th>
              <th>Parcelas</th>
              <th class="hide-phone">Repetem</th>
              {guess && <th>De costume</th>}
              <th>{guess ? 'Estimado' : 'Previsto'}</th>
            </tr>
          </thead>
          <tbody>
            {data.months.map((m) => (
              <tr key={m.key} onClick={() => setOpen(open === m.key ? null : m.key)} class="clickable-row">
                <td class="num">
                  {monthName(m.key)}
                  {m.open && <div class="muted">em aberto</div>}
                </td>
                <td class="num">{brl(m.installments, hidden)}</td>
                <td class="num hide-phone">{brl(m.recurring, hidden)}</td>
                {guess && <td class="num">{brl(m.variable, hidden)}</td>}
                <td class="num">
                  <strong>{brl(totalOf(m), hidden)}</strong>
                  {m.known > 0 && (
                    <div class="muted nowrap" data-tip="O que já é real neste mês: as faturas que o banco publicou e o que as faturas abertas já somam.">
                      já tem {brl(m.known, hidden)}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </ScrollX>
        {chosen && (
          <ul class="rows tall">
            {chosen.cards.map((c) => (
              <li key={c.id}>
                <div class="grow">
                  <div>{c.label}</div>
                  <div class="muted">
                    {c.state === 'closed'
                      ? `fatura fechada, o banco já informou o valor (parcelas ${brl(c.installments, hidden)})`
                      : `${c.state === 'open' ? 'fatura em aberto · ' : ''}parcelas ${brl(c.installments, hidden)} · repetem ${brl(c.recurring, hidden)}${guess ? ` · de costume ${brl(c.variable, hidden)}` : ''}`}
                  </div>
                </div>
                <strong>{brl(totalOf(c), hidden)}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>
      </div>
      <IncomePanel months={data.months.map((m) => ({ key: m.key, income: m.income, bills: totalOf(m) }))} hidden={hidden} />
      <h2 class="section-title">Parcelas em andamento</h2>
      <InstallmentsTab installments={installments} hidden={hidden} route={route} />
      <div class="panel">
        <div class="panel-head">
          <h3 class="card-title">Como foi calculado</h3>
          <Info
            label="Como a previsão é calculada"
            tip={'Parcelas já compradas vêm do plano de parcelas e são certas.\nAs cobranças que se repetem são as que apareceram em pelo menos 3 meses, com valor estável (até 10% de variação), e entram todo mês pelo último valor.\nO gasto de costume é uma média das últimas faturas fechadas depois de tirar parcelas e repetidas: é um chute e cai ou sobe conforme o seu mês.\nA fatura em aberto nunca é estimada abaixo do que já tem. Quando o banco já publicou a fatura de um cartão naquele mês, vale o valor publicado.\n"Previsto" é o que é certo; "Estimado" soma a média do gasto de costume.'}
          />
        </div>
        <ul class="mini-grid">
          {data.basis.map((b) => (
            <li key={b.card}>
              <span class="grow clip">{b.card}</span>
              <span class="muted nowrap">{b.bills} fatura(s) · média {brl(b.average, hidden)}</span>
            </li>
          ))}
        </ul>
        {data.recurring.length > 0 && (
          <>
            <h3 class="section-title">Cobranças que se repetem</h3>
            <ul class="mini-grid">
              {data.recurring.map((r) => (
                <li key={`${r.card}${r.description}`}>
                  <div class="grow">
                    <div class="clip">{r.description}</div>
                    <div class="muted clip">{r.card} · {r.months} meses</div>
                  </div>
                  <strong>{brl(r.amount, hidden)}</strong>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  );
}

function InstallmentsTab({ installments, hidden, route }: { installments: ReturnType<typeof useLoad<import('../api.ts').InstallmentsView>>; hidden: boolean; route: Route }) {
  const month = route.params.get('month');
  const card = route.params.get('card') ?? '';
  const finished = route.params.get('finished') === 'true';
  const v = installments.data;
  if (!v) return <Loading error={installments.error} />;
  const cards = [...new Map(v.purchases.map((p) => [p.accountId, p.card])).entries()];
  const shown = v.purchases.filter((p) => (finished || !p.finished) && (card === '' || p.accountId === card) && (!month || p.slots.some((s) => s.cycle === month)));
  const months = v.months.filter((m) => card === '' || v.purchases.some((p) => p.accountId === card && p.slots.some((s) => s.cycle === m.cycle)));
  return (
    <>
      <div class="chart-row">
      <div class="summary pair">
        <div>
          <span class="muted">Nesta fatura</span>
          <strong>{brl(v.thisCycle, hidden)}</strong>
        </div>
        <div>
          <span class="muted">Na próxima fatura</span>
          <strong>{brl(v.nextCycle, hidden)}</strong>
        </div>
        <div>
          <span class="muted">A pagar no total</span>
          <strong>{brl(v.remainingTotal, hidden)}</strong>
        </div>
        <div>
          <span class="muted">Compras em andamento</span>
          <strong>{v.purchases.filter((p) => !p.finished).length}</strong>
        </div>
      </div>
      <div class="panel chart-fit" style={{ '--cols': months.length }}>
        <div class="panel-head">
          <h3 class="card-title">Parcelas por fatura</h3>
          <Info label="Sobre o gráfico" tip="Clique em um mês para ver só as compras dele." />
        </div>
        <MonthBars compact months={months} hidden={hidden} height={150} valueOnSelected selected={month} onSelect={(m) => patchParams({ month: month === m ? null : m })} />
        <div class="legend">
          <span><i style={{ background: 'var(--good)' }} /> paga</span>
          <span><i style={{ background: 'var(--warn)' }} /> fatura fechada, a pagar</span>
          <span><i style={{ background: 'var(--accent)' }} /> fatura em aberto</span>
          <span><i style={{ background: 'var(--muted)' }} /> ainda não cobrada</span>
        </div>
      </div>
      </div>
      <div class="filters">
        <Select ariaLabel="Cartão" value={card} onChange={(value) => patchParams({ card: value || null })} options={[{ value: '', label: 'Todos os cartões' }, ...cards.map(([id, label]) => ({ value: id, label }))]} />
        <label class="check">
          <input type="checkbox" checked={finished} onChange={(e) => patchParams({ finished: (e.currentTarget as HTMLInputElement).checked ? 'true' : null })} />
          Mostrar compras já quitadas
        </label>
        {month && (
          <button class="chip on" onClick={() => patchParams({ month: null })}>
            Fatura {monthName(month)} ×
          </button>
        )}
      </div>
      <div class="panel">
        {shown.length === 0 ? (
          <div class="empty">Nenhuma compra parcelada com esses filtros.</div>
        ) : (
          <ul class="mini-grid purchase-grid">
            {shown.map((p) => (
              <PurchaseCard key={p.id} p={p} hidden={hidden} />
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function LimitsPanel({ data, hidden }: { data: CardsView; hidden: boolean }) {
  return (
    <div class="panel">
      <div class="summary">
        <div>
          <span class="muted">Limite total</span>
          <strong>{brl(data.totals.creditLimit, hidden)}</strong>
        </div>
        <div>
          <span class="muted">Usado</span>
          <strong>{brl(data.totals.used, hidden)}</strong>
        </div>
        <div>
          <span class="muted">Disponível</span>
          <strong>{brl(data.totals.available, hidden)}</strong>
        </div>
      </div>
      <ul class="rows tall">
        {limitRows(data).map((r) => {
          const fraction = r.limit > 0 ? r.used / r.limit : 0;
          return (
            <li key={r.key} class="limit-line">
              <div class="limit-name">
                {r.name}
                {r.shared && <span class="badge muted">limite compartilhado</span>}
              </div>
              <div class="limit-bar">
                <Meter fraction={fraction} color={usageColor(fraction)} tip={`Usado ${hidden ? '••••' : brl(r.used)} de ${hidden ? '••••' : brl(r.limit)}`} />
                <span class="muted limit-pct">{percent(fraction)}</span>
              </div>
              <div class="limit-use">
                <span class="muted">usado {brl(r.used, hidden)} de {brl(r.limit, hidden)}</span>
                <span class="limit-free">disponível {brl(r.limit - r.used, hidden)}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function CardsPage({ route, hidden, now }: { route: Route; now: Date; hidden: boolean }) {
  // No cycle in the address is the current one; `open` is everything still unpaid; a month is one due month.
  const choice = route.params.get('cycle') ?? CURRENT_CYCLE;
  // One card of the list, so its bill is one click away instead of a scroll.
  const wanted = route.params.get('only') ?? '';
  // Old links: installments now live under Futuras and limits under Faturas.
  const rawTab = route.params.get('tab') ?? 'cards';
  const tab = rawTab === 'installments' ? 'forecast' : rawTab === 'limits' ? 'cards' : rawTab;
  const bills = useLoad(() => api.bills(), []);
  const currentBill = bills.data ? (bills.data.bars.find((b) => b.current)?.key ?? 'open') : undefined;
  // Nothing is asked for before the bars say which bill is the current one.
  const resolved = resolveCycle(choice, bills.data?.bars);
  const cycle = resolved ?? 'open';
  const { data, error, loading } = useLoad(() => (resolved === undefined ? Promise.resolve(null) : api.cards(resolved)), [resolved]);
  const installments = useLoad(() => api.installments(), []);
  const today = localDay(now.toISOString());
  // The date shown is the oldest bill still owing; once it has passed, "next" would be a lie.
  const overdue = !!data?.totals.nextDueDate && data.totals.nextDueDate < today && data.totals.outstanding > 0;
  const listed = data?.cards.filter((card) => cycle === 'open' || card.cycle !== null) ?? [];
  // A card that has no bill in the chosen month cannot be the focus: the list shows them all again.
  const only = listed.some((card) => card.id === wanted) ? wanted : '';
  // Cards close on different days, so one month can have several due dates: the summary says so instead of showing the earliest as the only one.
  // A bill of R$ 0,00 (a card not used that month) can carry another due date, and it would stretch the range for nothing.
  const withBill = listed.filter((card) => cycle !== 'open' && card.cycle !== null);
  const billDues = [...new Set((withBill.some((card) => card.total > 0) ? withBill.filter((card) => card.total > 0) : withBill).map((card) => card.cycle!.dueDate))].sort();
  // In a chosen month the date comes from the bills listed below, empty ones included: the API's own date can be the one of a bill that is not on the page.
  const dueText = overdue || cycle === 'open'
    ? data?.totals.nextDueDate ? fullDay(data.totals.nextDueDate) : '–'
    : billDues.length > 1 ? `${dayMonth(billDues[0]!)} a ${fullDay(billDues[billDues.length - 1]!)}` : billDues[0] ? fullDay(billDues[0]) : '–';

  // The long readings of the totals live in the "i" of the first tile; a flag shows only when something is left unexplained.
  const totalsTip =
    cycle === 'open'
      ? 'O saldo devedor é o limite usado que cada banco informa: a fatura aberta, as faturas fechadas não pagas e todas as parcelas que ainda vão vencer. Por isso é maior que a fatura aberta.\nCartões que dividem o mesmo limite entram uma vez.\nA fatura aberta de cada cartão é a soma das compras do ciclo; quando o banco ainda não publicou a fatura, o app estima o valor pelo saldo menos as parcelas futuras e marca como estimado.\nCada cartão fecha num dia, então cada um aparece no seu ciclo atual.'
      : `Esta tela mostra só as faturas que vencem em ${monthLong(cycle, today)}: o total, o que falta pagar e o vencimento são destas faturas.\nLimite, saldo do emissor e outras faturas ficam de fora.`;
  const unexplainedTip = data ? `Na fatura em aberto, ${brl(data.totals.unexplained, hidden)} vêm do limite usado que o banco informa para o limite compartilhado e que nenhuma compra ou parcela listada explica. Por isso a soma dos cartões mostrados é menor que o total. Pode ser uma compra que o banco ainda não enviou; o que aparecer depois reduz esse valor.` : '';

  return (
    <div class="page-body">
      <h1 class="page-title">Cartões</h1>
      <div class="tabs">
        {[['cards', 'Faturas'], ['check', 'Conferir'], ['forecast', 'Futuras e parcelas']].map(([id, label]) => (
          <button key={id} class={tab === id ? 'tab on' : 'tab'} onClick={() => patchParams({ tab: id === 'cards' ? null : id })}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'cards' && bills.data && (
        <div class="panel">
          <div class="panel-head">
            <h3 class="card-title">Faturas por mês de vencimento</h3>
            <Info label="Sobre o gráfico" tip="Clique em uma barra para ver a fatura daquele mês." />
          </div>
          <Bars sizeKey="cards-history"
            hidden={hidden}
            height={150}
            valueOnSelected
            selected={cycle}
            onSelect={(key) => patchParams({ cycle: key === cycle || key === currentBill ? null : key })}
            data={bills.data.bars.map((b) => ({
              key: b.key,
              label: monthName(b.key).slice(0, 3),
              value: b.total,
              color: b.status === 'open' ? 'var(--accent)' : b.status === 'paid' ? 'var(--good)' : b.status === 'overdue' ? 'var(--bad)' : b.status === 'unknown' ? 'var(--muted)' : 'var(--warn)',
              tip: `Venc. ${monthName(b.key)}${b.current ? ' · ciclo atual' : ''}\n${hidden ? '••••' : brl(b.total)}${b.open ? ` · ${b.openCards} em aberto${b.closedCards > 0 ? `, ${b.closedCards} já fechada${b.closedCards === 1 ? '' : 's'}` : ''}` : b.outstanding > 0 ? ` · falta ${hidden ? '••••' : brl(b.outstanding)}` : ' · paga'}`,
            }))}
          />
          <div class="legend">
            <span data-tip="Os cartões fecham em dias diferentes: um mês pode ter faturas já fechadas e outras ainda abertas."><i style={{ background: 'var(--accent)' }} /> em aberto</span>
            <span><i style={{ background: 'var(--good)' }} /> paga</span>
            <span><i style={{ background: 'var(--warn)' }} /> a pagar</span>
            <span><i style={{ background: 'var(--muted)' }} /> pagamento não conferido</span>
            <span><i style={{ background: 'var(--bad)' }} /> vencida</span>
          </div>
        </div>
      )}
      {tab === 'cards' && (
        <div class="filters">
          <div class="seg" role="group" aria-label="Faturas em exibição">
            <button class={choice === CURRENT_CYCLE ? 'tab on' : 'tab'} aria-pressed={choice === CURRENT_CYCLE} onClick={() => patchParams({ cycle: null })} data-tip={CURRENT_TIP}>
              {currentLabel(currentBill, today)}
            </button>
            <button class={choice === 'open' ? 'tab on' : 'tab'} aria-pressed={choice === 'open'} onClick={() => patchParams({ cycle: 'open' })} data-tip={OPEN_TIP}>
              Em aberto
            </button>
          </div>
          <Select
            ariaLabel="Outros ciclos"
            value={/^\d{4}-\d{2}$/.test(choice) ? choice : ''}
            placeholder="Outros ciclos"
            options={otherCycles(data?.cycles ?? [], currentBill, choice, bills.data?.bars).map(cycleOption)}
            onChange={(value) => value !== '' && patchParams({ cycle: choiceOf(value, currentBill) === CURRENT_CYCLE ? null : value })}
          />
        </div>
      )}
      {tab === 'cards' && resolved !== undefined && <div class="muted">{cycleCaption(cycle, today)}</div>}
      {tab === 'cards' && listed.length > 2 && (
        <div class="filters">
          <Chip on={only === ''} onClick={() => patchParams({ only: null })}>
            Todos os cartões
          </Chip>
          {listed.map((card) => (
            <Chip key={card.id} on={only === card.id} onClick={() => patchParams({ only: only === card.id ? null : card.id })}>
              {cardLabel(card)}
            </Chip>
          ))}
        </div>
      )}
      {tab === 'check' && <CheckTab hidden={hidden} now={now} />}
      {tab === 'check' ? null : error || ((loading || resolved === undefined) && !data) ? (
        <Loading error={error} />
      ) : data ? (
        <>
          {tab === 'cards' && (
            <>
              <div class="summary fit">
                <div>
                  <span class="muted tile-label">
                    {cycle === 'open' ? 'A pagar' : `A pagar com venc. ${monthName(cycle)}`}
                    <Info label="Como ler estes números" tip={totalsTip} />
                  </span>
                  <strong>{brl(data.totals.toPay, hidden)}</strong>
                  {data.totals.unexplained > 0 && (
                    <span class="badge warn" data-tip={unexplainedTip}>
                      {brl(data.totals.unexplained, hidden)} sem compra listada
                    </span>
                  )}
                </div>
                {cycle === 'open' && (
                  <>
                    <div>
                      <span class="muted">Fatura aberta</span>
                      <strong>{brl(data.totals.toPay - data.totals.outstanding, hidden)}</strong>
                    </div>
                    <div>
                      <span class="muted">Fechadas não pagas</span>
                      <strong>{brl(data.totals.outstanding, hidden)}</strong>
                    </div>
                  </>
                )}
                <div>
                  <span class="muted">{overdue ? 'Vencimento mais antigo em atraso' : cycle === 'open' ? 'Próximo vencimento' : 'Vencimento'}</span>
                  <strong class={overdue ? 'bad-text' : ''}>{dueText}</strong>
                </div>
                {cycle === 'open' && (
                  <>
                    <div>
                      <span class="muted">Parcelas de faturas futuras</span>
                      <strong>{brl(data.totals.futureInstallments, hidden)}</strong>
                    </div>
                    <div>
                      <span class="muted">Saldo devedor nos emissores</span>
                      <strong>{brl(data.totals.reportedByIssuer, hidden)}</strong>
                    </div>
                  </>
                )}
              </div>
              <div class="cards-grid">
                {listed.filter((card) => only === '' || card.id === only).map((card) => (
                  <CardBlock key={card.id} card={card} cycle={cycle} hidden={hidden} today={today} />
                ))}
              </div>
              {cycle !== 'open' && !data.cards.some((card) => card.cycle !== null) && <div class="empty">Nenhum cartão tem fatura com vencimento em {monthName(cycle)}.</div>}
              <h2 class="section-title">
                Limites{' '}
                <Info label="Sobre os limites" tip="Cartões que dividem um limite aparecem juntos, e o limite é contado uma vez no total. Cartões ocultos em Ajustes não entram." />
              </h2>
              <LimitsPanel data={data} hidden={hidden} />
            </>
          )}
          {tab === 'forecast' && <ForecastTab hidden={hidden} installments={installments} route={route} />}
        </>
      ) : null}
    </div>
  );
}
