import { inLots } from './balance-lots.ts';
import { invalidateData } from '../invalidate.ts';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { BalanceNode, BalanceView, BalanceWarning } from '../api.ts';
import { Info } from '../Info.tsx';
import { brl, parseBrl, percent, plural } from '../format.ts';
import { Button, Field, Panel, Tabs } from '../ds.tsx';
import { useLoad, useStoredFlag } from '../hooks.ts';
import { Select } from '../Select.tsx';
import { Loading, RangeBar, ScrollX, Switch } from '../ui.tsx';
import { AlertIcon, ChevronDownIcon, ChevronRightIcon, IconButton, UndoIcon } from '../icons.tsx';
import { editPlan, maxFor, takesMoney } from './balance-edit.ts';

const num = (v: number): string => (Math.round(v * 10) / 10).toString().replace('.', ',');
const cents = (text: string): number | null => (text.trim() === '' ? null : parseBrl(text, { allowZero: true }));

const monthLabel = (months: number, now: Date): string => {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 1));
  return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
};

type Tab = 'plan' | 'projection' | 'scenario';

/** An amount to buy or sell in a column: the arrow says which, a dash says none. */
function Money({ value, hidden, tone, label }: { value: number; hidden: boolean; tone: 'good' | 'bad' | 'plain'; label: string }) {
  if (value === 0) return <span class="muted bal-money" data-label={label}>—</span>;
  return <span class={`bal-money ${tone === 'plain' ? '' : tone === 'good' ? 'good-text' : 'bad-text'}`} data-label={label}>{brl(value, hidden)}</span>;
}

function warningText(w: BalanceWarning, nameOf: (id: string | undefined) => string, hidden: boolean): string {
  switch (w.code) {
    case 'targetsBelow100': return `As metas das classes somam ${num(w.value)}%: o que falta é dividido entre as outras.`;
    case 'targetsAbove100': return `As metas das classes somam ${num(w.value)}%: elas são reduzidas na mesma proporção.`;
    case 'frozenOverTarget': return `${nameOf(w.nodeId)} está acima da meta e só vendendo volta a ela.`;
    case 'inactiveHeld': return `${nameOf(w.nodeId)} ainda não vale (patrimônio mínimo), então não recebe aporte nem é vendida.`;
    case 'noTargetsInClass': return `${nameOf(w.nodeId)} não tem meta por ativo nem por divisão: o valor fica na classe.`;
    case 'newAssets': return `${nameOf(w.nodeId)}: ${w.value} ${plural(w.value, 'ativo da lista ainda não tem', 'ativos da lista ainda não têm')} posição.`;
    case 'amountBelowBuyOnly': return `O aporte não basta para equilibrar sem vender: faltam ${brl(w.value, hidden)}.`;
    case 'blockerZeroTarget': return `${nameOf(w.nodeId)} tem meta 0% e só vendendo zera.`;
    case 'unplaced': return `${brl(w.value, hidden)} não encontrou onde entrar${w.nodeId ? ` em ${nameOf(w.nodeId)}` : ''}.`;
    case 'capRedistributed': return `${nameOf(w.nodeId)} está no limite da meta.`;
  }
}

/** The lines to list: every warning, with the classes that have assets still without a position joined in one line. */
function warningLines(warnings: BalanceWarning[], nameOf: (id: string | undefined) => string, hidden: boolean): string[] {
  const fresh = warnings.filter((w) => w.code === 'newAssets');
  const lines = warnings.filter((w) => w.code !== 'newAssets').map((w) => warningText(w, nameOf, hidden));
  if (fresh.length > 0) {
    const total = fresh.reduce((s, w) => s + w.value, 0);
    lines.push(`${total} ${plural(total, 'ativo da lista ainda não tem', 'ativos da lista ainda não têm')} posição (${fresh.map((w) => nameOf(w.nodeId)).join(', ')}).`);
  }
  return lines;
}

/** The share now and the target, then the share after. */
function Shares({ n }: { n: BalanceNode }) {
  return <span class="bal-pct muted">{percent(n.currentPct / 100)} → {n.frozen ? '—' : `${num(n.targetPct)}%`}</span>;
}

function NameOf({ n, muted, pinned }: { n: BalanceNode; muted?: boolean; pinned?: boolean }) {
  return (
    <span class={`c-name clip ${muted ? 'muted' : ''}`} data-tip={n.name}>
      {n.name}
      {pinned && <span class="pinned fine"> · fixo</span>}
      {n.isNew && <span class="muted fine"> · novo</span>}
      {n.frozen === 'avoid' && <span class="muted fine"> · fora da carteira</span>}
      {n.frozen === 'kept' && <span class="muted fine"> · ainda não vale</span>}
    </span>
  );
}

/** How a line can be bought, with a form to correct it: the price of one unit and the smallest first purchase. */
function LotLine({ n, hidden, children }: { n: BalanceNode; hidden: boolean; /** Draws the row with the button beside the name. */ children: (button: ComponentChildren) => ComponentChildren }) {
  const [editing, setEditing] = useState(false);
  const show = (v: number | undefined) => (v ? (v / 100).toFixed(2).replace('.', ',') : '');
  const [unit, setUnit] = useState(show(n.unit));
  const [min, setMin] = useState(show(n.min));
  const [error, setError] = useState<string | null>(null);
  const units = n.unit ? Math.round(n.buy / n.unit) : 0;
  const text = [n.unit ? `${units > 0 ? `${units} × ` : 'cota '}${brl(n.unit, hidden)}` : '', n.min ? `mínimo ${brl(n.min, hidden)}` : ''].filter(Boolean).join(' · ');
  const save = async () => {
    setError(null);
    try {
      await api.saveLot({ key: n.id, unit: cents(unit) || null, min: cents(min) || null });
      invalidateData();
      setEditing(false);
    } catch {
      setError('Não foi possível salvar.');
    }
  };
  const button = (
    <button type="button" class="link muted fine bal-lot-open" aria-expanded={editing} onClick={() => { setUnit(show(n.unit)); setMin(show(n.min)); setEditing(!editing); }}>{text || 'Informar cota ou mínimo'}</button>
  );
  const form = editing && (
    <div class="bal-lot bal-lot-form">
      <Field label="Preço da cota (R$)"><input aria-label={`Preço da cota de ${n.name}`} inputMode="decimal" value={unit} onInput={(e) => setUnit((e.currentTarget as HTMLInputElement).value)} /></Field>
      <Field label="Aplicação mínima (R$)"><input aria-label={`Aplicação mínima de ${n.name}`} inputMode="decimal" value={min} onInput={(e) => setMin((e.currentTarget as HTMLInputElement).value)} /></Field>
      <Button variant="primary" size="sm" onClick={() => void save()}>Salvar</Button>
      {error && <span class="error">{error}</span>}
    </div>
  );
  return <>{children(button)}{form}</>;
}

/** A line inside a class: what it gets follows the class. */
function SubRow({ n, hidden, exact }: { n: BalanceNode; hidden: boolean; exact: boolean }) {
  const row = (lot?: ComponentChildren) => (
    <div class="bal-cols bal-sub">
      {lot ? <span class="bal-asset"><NameOf n={n} muted />{lot}</span> : <NameOf n={n} muted />}
      <Shares n={n} />
      <span class={`bal-give${n.buy > 0 ? '' : ' idle'}`} data-label="Aportar">
        <span class="bal-slot" />
        <span class={`bal-money ${n.buy > 0 ? 'good-text' : 'muted'}`}>{n.buy > 0 ? brl(n.buy, hidden) : '—'}</span>
        <span class="bal-lock" />
      </span>
      <Money value={n.sell} hidden={hidden} tone="bad" label="Vender" />
      <span class="bal-pct bal-after" data-label="Depois">{percent(n.afterPct / 100)}</span>
    </div>
  );
  return exact && n.kind !== 'rest' ? <LotLine n={n} hidden={hidden}>{row}</LotLine> : row();
}

/** A class: the slider moves what it gets, and the free classes share what is left. */
function ClassRow({ n, hidden, open, onToggle, max, step, locked, onMove, onFree, lot }: {
  /** How to buy it, beside the name, for a class that takes the money itself. */
  lot?: ComponentChildren; n: BalanceNode; hidden: boolean; open: boolean; onToggle: () => void; max: number; step: number; locked: boolean; onMove: (cents: number) => void; onFree: () => void;
}) {
  const movable = takesMoney(n) && max > 0;
  const name = (
    <button class="bal-name" onClick={onToggle} aria-expanded={open}>
      <span class="c-chevron" aria-hidden="true">{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</span>
      <NameOf n={n} pinned={locked} />
    </button>
  );
  return (
    <div class={`bal-cols bal-class ${locked ? 'locked' : ''}`}>
      {lot ? <span class="bal-asset">{name}{lot}</span> : name}
      <Shares n={n} />
      <span class={`bal-give${movable || n.buy > 0 ? '' : ' idle'}`} data-label="Aportar">
        {movable ? (
          <RangeBar label={`Aporte em ${n.name}`} max={max} step={step} value={Math.min(n.buy, max)} valueText={brl(n.buy, hidden)} onInput={onMove} />
        ) : <span class="bal-slot" />}
        <span class={`bal-money ${n.buy > 0 ? 'good-text' : 'muted'}`}>{n.buy > 0 ? brl(n.buy, hidden) : '—'}</span>
        <span class="bal-lock">{locked && <IconButton label="Soltar: volta a seguir o cálculo" onClick={onFree}><UndoIcon /></IconButton>}</span>
      </span>
      <Money value={n.sell} hidden={hidden} tone="bad" label="Vender" />
      <span class="bal-pct bal-after" data-label="Depois">{percent(n.afterPct / 100)}</span>
    </div>
  );
}

function PlanHead() {
  return (
    <div class="bal-cols bal-head muted fine" aria-hidden="true">
      <span />
      <span class="bal-pct">Hoje → meta</span>
      <span class="bal-give" data-tip="Arraste para escolher quanto vai para a classe; as outras dividem o resto">Aportar</span>
      <span class="bal-money sell-col">Vender</span>
      <span class="bal-pct bal-after">Depois</span>
    </div>
  );
}

/** A slider step that keeps round amounts: about 1/200 of the money, at least R$ 1. */
function stepOf(pool: number): number {
  const raw = Math.max(100, pool / 200);
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  const nice = [1, 2, 5, 10].map((m) => m * power).find((x) => x >= raw) ?? raw;
  return Math.max(100, Math.round(nice / 100) * 100);
}

/** Contribution, rebalancing and projection in one place: the same engine answers all three. */
export function BalancePanel({ hidden, now }: { hidden: boolean; now: Date }) {
  const [amountText, setAmountText] = useState('');
  const [monthlyText, setMonthlyText] = useState('');
  const [months, setMonths] = useState('36');
  const [returnText, setReturnText] = useState('0');
  const [toleranceText, setToleranceText] = useState('2');
  const [wealthText, setWealthText] = useState('');
  const [sell, setSell] = useState(false);
  const [exact, setExact] = useStoredFlag('gmf.balanceLots', false);
  const [sellTo, setSellTo] = useState<'edge' | 'target'>('edge');
  const [tab, setTab] = useState<Tab>('plan');
  const [open, setOpen] = useState<string | null>(null);
  // Which split of an open class to list: its own lines ('') or the same money seen by one division.
  const [splitBy, setSplitBy] = useState('');
  const query = new URLSearchParams();
  const put = (name: string, value: number | null) => value !== null && query.set(name, String(value));
  put('amount', cents(amountText));
  put('monthly', cents(monthlyText));
  put('wealth', cents(wealthText));
  const monthsNumber = Number(months);
  if (Number.isInteger(monthsNumber) && monthsNumber > 0 && monthsNumber <= 240) query.set('months', String(monthsNumber));
  const returnNumber = Number(returnText.replace(',', '.'));
  if (Number.isFinite(returnNumber) && returnNumber !== 0) query.set('return', String(returnNumber));
  const toleranceNumber = Number(toleranceText.replace(',', '.'));
  if (Number.isFinite(toleranceNumber) && toleranceNumber >= 0) query.set('tolerance', String(toleranceNumber));
  if (sell) {
    query.set('sell', '1');
    query.set('sellTo', sellTo);
  }
  const qs = query.toString();
  const loaded = useLoad(() => api.balance(qs === '' ? '' : `?${qs}`), [qs]);
  // Amounts the owner set by hand, by class. A new calculation starts from the suggestion again.
  const [locks, setLocks] = useState<Record<string, number>>({});
  useEffect(() => setLocks({}), [qs]);
  const v: BalanceView | null = loaded.data;
  if (!v) return <Panel><Loading error={loaded.error} /></Panel>;
  const edited = editPlan(v, locks);
  const lots = exact ? inLots(edited, v.params.amount, v.afterWealth) : null;
  const plan = lots ?? edited;
  const step = stepOf(plan.pool);
  const projection = v.projection;
  const shown = projection ? projection.points.filter((p) => p.month === 1 || p.month % (projection.points.length > 48 ? 12 : 6) === 0 || p.month === projection.reachedAt || p.month === projection.points.length) : [];
  const nameOf = (id: string | undefined) => v.classes.find((c) => c.id === id)?.name ?? 'A classe';
  const field = (label: string, value: string, set: (t: string) => void, placeholder: string, aria: string, tip?: string) => (
    <Field label={label} info={tip}>
      <input aria-label={aria} inputMode="decimal" placeholder={placeholder} value={value} onInput={(e) => set((e.currentTarget as HTMLInputElement).value)} />
    </Field>
  );
  const tabs: Array<[Tab, string]> = [['plan', 'Plano'], ['projection', 'Projeção'], ['scenario', 'Metas por patrimônio']];
  const buyOnly = v.buyOnly;
  const showSell = sell || plan.classes.some((c) => c.sell > 0);
  const warnings = warningLines(v.warnings, nameOf, hidden);
  const monthlyGoal = v.params.monthly;
  const basis = v.params.amount > 0 || v.totals.sell > 0 ? `aporte de ${brl(v.params.amount, hidden)}${v.totals.sell > 0 ? ` e ${brl(v.totals.sell, hidden)} de vendas` : ''}` : 'informe o aporte agora';
  return (
    <Panel
      level={3}
      title="Aportar e rebalancear"
      actions={
        <span class="icon-row">
          {plan.edited && <IconButton label="Voltar ao sugerido" onClick={() => setLocks({})}><UndoIcon /></IconButton>}
          <Info
            label="Sobre aportar e rebalancear"
            tip={'O aporte primeiro equilibra: fecha as maiores diferenças até a meta, em reais, e elas diminuem juntas. Assim o maior desvio fica o menor possível para o valor. Quando tudo chega na meta, o que sobra se divide pelas metas, em todas as classes e dentro delas (ativos, ou os valores de uma divisão).\nArraste o aporte de uma classe para fixar o valor: as outras dividem o resto pela mesma regra.\nCom "Permitir vender", o que passou da meta (além da tolerância) e o que não é recomendado são vendidos, e o dinheiro entra no mesmo cálculo. Nenhuma linha compra e vende ao mesmo tempo.\nA projeção repete o plano todo mês, com o aporte mensal e o retorno ao ano. Todas as posições rendem o mesmo: ela mostra como os pesos se movem, não quanto você vai ganhar.'}
          />
        </span>
      }
    >
      <div class="alloc-params">
        {field('Aporte agora (R$)', amountText, setAmountText, 'R$ 0,00', 'Aporte agora')}
        {field('Aporte por mês (R$)', monthlyText, setMonthlyText, monthlyGoal ? brl(monthlyGoal, hidden) : 'R$ 0,00', 'Aporte por mês', monthlyGoal ? `Vazio usa a meta mensal dos investimentos, ${brl(monthlyGoal, hidden)}.` : 'Vazio, a projeção não tem aporte mensal.')}
        {field('Tolerância (p.p.)', toleranceText, setToleranceText, '2', 'Tolerância')}
        <div class="field bal-sell">
          <Switch label="Cotas inteiras" checked={exact} onChange={setExact} title="Sugere só o que dá para comprar: cotas inteiras pelo preço de cada ativo e aplicações mínimas" />
        </div>
        <div class={`field bal-sell${sell ? ' wide' : ''}`}>
          <Switch label="Permitir vender" checked={sell} onChange={setSell} title="Vende o que passou da meta e o que não é recomendado, e usa o dinheiro nas compras" />
          {sell && (
            <Select
              ariaLabel="Até onde vender"
              value={sellTo}
              onChange={(x) => setSellTo(x === 'target' ? 'target' : 'edge')}
              options={[{ value: 'edge', label: 'Vender até a borda da tolerância', short: 'Até a tolerância' }, { value: 'target', label: 'Vender até a meta', short: 'Até a meta' }]}
            />
          )}
        </div>
      </div>

      <div class="summary">
        <div>
          <span class="muted">Comprar{v.totals.phase2 > 0 && !plan.edited && <Info label="Sobre o valor a comprar" tip={`${brl(v.totals.phase1, hidden)} equilibram as classes até a meta, e ${brl(v.totals.phase2, hidden)} de excedente são divididos pelas metas.`} />}</span>
          <strong class="good-text">{brl(plan.buy, hidden)}</strong>
          <span class="muted fine">{plan.edited ? (plan.unplaced > 0 ? `${brl(plan.unplaced, hidden)} sem destino` : 'ajustado à mão') : basis}{lots && lots.left > 0 ? ` · sobra ${brl(lots.left, hidden)}` : ''}</span>
        </div>
        <div>
          <span class="muted">Vender</span>
          <strong class={v.totals.sell > 0 ? 'bad-text' : ''}>{brl(v.totals.sell, hidden)}</strong>
          <span class="muted fine">{sell ? `giro de ${percent(v.totals.turnoverPct / 100)} do patrimônio` : 'venda desligada'}</span>
        </div>
        <div>
          <span class="muted">Distância após o plano</span>
          <strong>{num(v.totals.distanceBefore)} → {num(plan.distanceAfter)} p.p.</strong>
          <span class="muted fine">maior desvio depois: {num(plan.worstAfter)} p.p.</span>
        </div>
        <div>
          <span class="muted">Aporte sem vender</span>
          <strong>{buyOnly.blockers.length > 0 ? 'não dá' : buyOnly.contribution === 0 ? 'já está' : brl(buyOnly.contribution ?? 0, hidden)}</strong>
          <span class="muted fine">
            {buyOnly.blockers.length > 0 ? `${buyOnly.blockers.map((b) => b.name).join(', ')}: meta 0%` : buyOnly.months !== null ? `${buyOnly.months} ${plural(buyOnly.months, 'mês', 'meses')} de aporte mensal` : 'para nada ficar acima da meta'}
          </span>
        </div>
      </div>

      {warnings.length > 0 && (
        <details class="bal-warnings">
          <summary><AlertIcon />{warnings.length} {plural(warnings.length, 'aviso', 'avisos')}</summary>
          <ul>
            {warnings.map((text) => <li key={text}>{text}</li>)}
          </ul>
        </details>
      )}

      <Tabs kind="chips" label="O que mostrar" value={tab} onChange={setTab} items={tabs.map(([id, label]) => ({ id, label }))} />

      {tab === 'plan' && (
        v.classes.length === 0 ? <div class="empty">Nenhuma classe na análise.</div> : (
          <div class={`bal-table${showSell ? '' : ' no-sell'}`}>
            <PlanHead />
            <ul class="rows tall">
              {plan.classes.map((c) => {
                const row = (lot?: ComponentChildren) => (
                  <ClassRow
                    n={c}
                    lot={lot}
                    hidden={hidden}
                    open={open === c.id}
                    onToggle={() => { setOpen(open === c.id ? null : c.id); setSplitBy(''); }}
                    max={maxFor(v, locks, c.id)}
                    step={step}
                    locked={c.id in locks}
                    onMove={(cents) => setLocks({ ...locks, [c.id]: Math.min(cents, maxFor(v, locks, c.id)) })}
                    onFree={() => { const next = { ...locks }; delete next[c.id]; setLocks(next); }}
                  />
                );
                return (
                <li key={c.id} class="expandable">
                  {exact && c.children.length === 0 && (takesMoney(c) || c.sell > 0) ? <LotLine n={c} hidden={hidden}>{row}</LotLine> : row()}
                  {open === c.id && (
                    <div class="bal-children">
                      {(() => {
                        const ways: Array<[string, string, BalanceNode[]]> = [];
                        if (c.children.length > 0) ways.push(['', `Por ${c.split === 'Ativos' ? 'ativo' : c.split}`, c.children]);
                        for (const x of c.views) ways.push([x.dimension, `Por ${x.dimension}`, x.lines]);
                        if (ways.length === 0) return <div class="muted fine">Sem meta por ativo nem por divisão: o valor fica na classe.</div>;
                        const chosen = ways.find(([key]) => key === splitBy) ?? ways[0]!;
                        return (
                          <>
                            {ways.length > 1 ? (
                              <Tabs kind="chips" class="bal-split-tabs" label={`Como dividir ${c.name}`} value={chosen[0]} onChange={setSplitBy} items={ways.map(([id, label]) => ({ id, label }))} />
                            ) : <div class="muted bal-split">{chosen[1]}</div>}
                            {chosen[2].map((x) => <SubRow key={x.id} n={x} hidden={hidden} exact={exact} />)}
                          </>
                        );
                      })()}
                    </div>
                  )}
                </li>
                );
              })}
            </ul>
          </div>
        )
      )}

      {tab === 'projection' && (
        <>
          <div class="alloc-params">
            {field('Meses', months, setMonths, '36', 'Meses de projeção')}
            {field('Retorno ao ano (%)', returnText, setReturnText, '0', 'Retorno ao ano')}
          </div>
          {projection ? (
            <>
              <div class="muted">
                {projection.reachedAt !== null ? `Na meta em ${projection.reachedAt} ${projection.reachedAt === 1 ? 'mês' : 'meses'} (${monthLabel(projection.reachedAt, now)}).` : `Fora da meta em ${projection.points.length} meses.`}{' '}
                <Info
                  label="Detalhes da projeção"
                  tip={[
                    `Na meta é quando todas as classes ficam a até ${num(v.params.tolerancePp)} p.p. dela.`,
                    ...projection.activations.map((a) => `${a.name} passa a valer em ${monthLabel(a.month, now)}.`),
                    ...(projection.monthly <= 0 ? ['Sem aporte mensal: os pesos só mudam pelo retorno.'] : []),
                    `Aportado ${brl(projection.contributed, hidden)}${sell ? `, vendido ${brl(projection.sold, hidden)}` : ''}.`,
                  ].join('\n')}
                />
              </div>
              <ScrollX stickyFirst minWidth={220 + projection.classes.length * 110}>
                <table class="table bal-proj">
                  <thead>
                    <tr>
                      <th>Mês</th>
                      <th>Patrimônio</th>
                      <th>Maior desvio</th>
                      {projection.classes.map((c) => <th key={c.id}>{c.name}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((p) => (
                      <tr key={p.month}>
                        <td class="num">{monthLabel(p.month, now)}</td>
                        <td class="num">{brl(p.wealth, hidden)}</td>
                        <td class={p.worst <= v.params.tolerancePp ? 'num good-text' : 'num'}>{num(p.worst)} p.p.</td>
                        {projection.classes.map((c) => <td key={c.id} class="num">{percent((p.pct[c.id] ?? 0) / 100)}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollX>
            </>
          ) : <div class="empty">Informe os meses para projetar.</div>}
        </>
      )}

      {tab === 'scenario' && (
        <>
          <div class="alloc-params">{field('Patrimônio (R$)', wealthText, setWealthText, 'o de hoje', 'Patrimônio para as metas')}</div>
          <ul class="rows">
            {v.scenario.classes.map((c) => (
              <li key={c.classId}>
                <span class="grow clip">{c.name}</span>
                <span class="muted">{c.inactive ? 'ainda não vale' : c.capped ? 'no limite' : ''}</span>
                <span>{num(c.adjustedPct)}%{c.adjustedPct !== c.targetPct && <span class="muted"> (meta {num(c.targetPct)}%)</span>}</span>
              </li>
            ))}
          </ul>
          <div class="muted fine">Metas para um patrimônio de {brl(v.scenario.wealth, hidden)}.</div>
        </>
      )}
    </Panel>
  );
}
