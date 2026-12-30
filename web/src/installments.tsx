import { Fragment } from 'preact';
import { useState } from 'preact/hooks';
import type { InstallmentPurchase, InstallmentSlot } from './api.ts';
import { isPhone } from './breakpoint.ts';
import { Bars, usePages } from './charts.tsx';
import { brl, brlCompact, monthName } from './format.ts';
import { payoffRows } from './timeline.ts';
import { Info } from './Info.tsx';
import { IconButton, ListIcon } from './icons.tsx';
import { Go } from './ui.tsx';

export const SLOT_LABEL: Record<InstallmentSlot['status'], string> = {
  paid: 'paga',
  billed: 'fatura fechada, a pagar',
  open: 'no ciclo em aberto',
  future: 'ainda não cobrada',
};

export const SLOT_COLOR: Record<InstallmentSlot['status'], string> = {
  paid: 'var(--good)',
  billed: 'var(--warn)',
  open: 'var(--accent)',
  future: 'var(--track)',
};

/** One square per installment, coloured by what has happened to it. */
export function SlotStrip({ p, hidden }: { p: InstallmentPurchase; hidden: boolean }) {
  return (
    <div class="strip" role="img" aria-label={`${p.paid} pagas de ${p.total}`}>
      {p.slots.map((s) => (
        <span
          key={s.number}
          class={s.inferred ? 'slot inferred' : 'slot'}
          style={{ background: SLOT_COLOR[s.status] }}
          data-tip={`Parcela ${s.number} de ${p.total}\nFatura com venc. ${monthName(s.cycle)}\n${SLOT_LABEL[s.status]}${s.inferred ? ' (mês estimado)' : ''}\n${brl(p.amount, hidden)}`}
        />
      ))}
    </div>
  );
}

/** Installment by installment: bill, status and date. */
function SlotTable({ p }: { p: InstallmentPurchase }) {
  return (
      <table class="table slot-table">
        <thead>
          <tr>
            <th>Parcela</th>
            <th>Fatura (venc.)</th>
            <th>Situação</th>
            <th class="num">
              Data <Info tip="Dia da compra ou da cobrança desta parcela, quando o banco a listou." label="Sobre a data" />
            </th>
          </tr>
        </thead>
        <tbody>
          {p.slots.map((s) => (
            <tr key={s.number}>
              <td class="num">
                {p.customName !== null ? `${p.customName} ` : ''}
                {s.number}/{p.total}
              </td>
              <td class="num">
                <Go page="cards" params={{ cycle: s.cycle }}>
                  {monthName(s.cycle)}
                </Go>
              </td>
              <td>
                <span class="nowrap">
                  <span class="dot-status" style={{ background: SLOT_COLOR[s.status] }} /> {SLOT_LABEL[s.status]}
                </span>
                {s.inferred && (
                  <>
                    {' · '}
                    <Info tip="O banco não listou esta parcela: o app deduz o mês contando a partir das parcelas que ele listou.">estimada</Info>
                  </>
                )}
              </td>
              <td class="num">{s.day ? s.day.split('-').reverse().join('/') : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
  );
}

/** Compact card for the installments page: name, progress strip, amounts, and the slot table behind an icon button. */
export function PurchaseCard({ p, hidden }: { p: InstallmentPurchase; hidden: boolean }) {
  const [open, setOpen] = useState(false);
  const next = p.slots.find((s) => s.status !== 'paid');
  return (
    <li class="purchase-card">
      <div class="purchase-head">
        <div class="grow">
          <div class="clip" data-tip={p.customName !== null ? `${p.customName}\nBanco: ${p.description}` : undefined}>
            <strong>{p.customName ?? p.description}</strong>
          </div>
          <div class="muted clip">{p.card}</div>
        </div>
        <IconButton label={open ? 'Ocultar parcelas' : 'Ver parcelas'} onClick={() => setOpen(!open)}>
          <ListIcon />
        </IconButton>
      </div>
      <SlotStrip p={p} hidden={hidden} />
      <div class="purchase-foot">
        <strong>{brl(p.amount, hidden)}</strong>
        <span class="muted nowrap">{p.finished ? `quitada (${p.total}x)` : p.remaining === p.amount ? '' : `restam ${brl(p.remaining, hidden)}`}</span>
      </div>
      <div class="muted clip purchase-note">{p.finished ? '' : `${p.paid} de ${p.total} pagas${next ? ` · próxima na fatura de ${monthName(next.cycle)}` : ''}`}</div>
      {open && <SlotTable p={p} />}
    </li>
  );
}

/**
 * When each purchase ends: a row per purchase with a block in every month it still pays, the one that ends first on top, and what each
 * month adds up to. A name opens the installments of that purchase.
 */
export function PayoffChart({ purchases, months, hidden }: { purchases: InstallmentPurchase[]; months: Array<{ cycle: string; billed: number; open: number; future: number }>; hidden: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const rows = payoffRows(purchases, months.map((m) => m.cycle));
  // Only the months that fit beside the names are drawn; the others are a page away, and the chart opens on the current one.
  const pages = usePages(months.length, 40, 0, false, -1, isPhone() ? 112 : 160);
  const shown = months.slice(pages.from, pages.to);
  return (
    <div ref={pages.box} class="payoff-box">
      <table class="table payoff">
        <thead>
          <tr>
            <th>Compra</th>
            {shown.map((m) => <th key={m.cycle} data-tip={`Fatura com venc. ${monthName(m.cycle)}`}>{monthName(m.cycle).slice(0, 3)}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ purchase: p, cells }) => (
            <Fragment key={p.id}>
              <tr>
                <td>
                  <button type="button" class="payoff-name" onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id} data-tip={`${p.customName ?? p.description}\n${p.card}\n${p.paid} de ${p.total} pagas`}>
                    <span class="clip">{p.customName ?? p.description}</span>
                    <span class="muted fine">falta {brl(p.remaining, hidden)}</span>
                  </button>
                </td>
                {cells.slice(pages.from, pages.to).map((cell, i) => (
                  <td key={shown[i]!.cycle}>
                    {cell && <span class={cell.inferred ? 'payoff-block inferred' : 'payoff-block'} style={{ background: cell.status === 'future' ? 'var(--muted)' : SLOT_COLOR[cell.status] }} data-tip={`Parcela ${cell.number} de ${p.total} · ${brl(p.amount, hidden)}\n${SLOT_LABEL[cell.status]}${cell.inferred ? ' (mês estimado)' : ''}`} />}
                  </td>
                ))}
              </tr>
              {open === p.id && (
                <tr>
                  <td colSpan={shown.length + 1}><SlotTable p={p} /></td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th>Por mês</th>
            {shown.map((m) => <td key={m.cycle} class="money">{brlCompact(m.billed + m.open + m.future, hidden)}</td>)}
          </tr>
        </tfoot>
      </table>
      {pages.pager}
    </div>
  );
}

/** What the installments weigh on each bill, month by month. The colour is the least settled status in the month. */
export function MonthBars({ months, hidden, selected, onSelect, height = 110, compact = false }: { months: Array<{ cycle: string; paid: number; billed: number; open: number; future: number; count: number }>; hidden: boolean; selected?: string | null; onSelect?: (cycle: string) => void; height?: number; /** Slim bars at the left (see `Bars`). */ compact?: boolean }) {
  return (
    <Bars sizeKey="installments" fromEnd={false}
      // Opens on the first month that still has something to pay.
      startAt={selected ?? months.find((m) => m.billed + m.open + m.future > 0)?.cycle}
      compact={compact}
      hidden={hidden}
      height={height}
      selected={selected ?? undefined}
      onSelect={onSelect}
      data={months.map((m) => {
        const status: InstallmentSlot['status'] = m.billed > 0 ? 'billed' : m.open > 0 ? 'open' : m.future > 0 ? 'future' : 'paid';
        const total = m.paid + m.billed + m.open + m.future;
        return {
          key: m.cycle,
          label: monthName(m.cycle).slice(0, 3),
          value: total,
          color: status === 'future' ? 'var(--muted)' : SLOT_COLOR[status],
          tip: `Fatura com venc. ${monthName(m.cycle)} · ${m.count} parcela(s)\n${brl(total, hidden)}\n${m.paid > 0 ? `pagas ${brl(m.paid, hidden)}\n` : ''}${m.billed > 0 ? `a pagar ${brl(m.billed, hidden)}\n` : ''}${m.open > 0 ? `no ciclo aberto ${brl(m.open, hidden)}\n` : ''}${m.future > 0 ? `ainda não cobradas ${brl(m.future, hidden)}` : ''}`.trim(),
        };
      })}
    />
  );
}
