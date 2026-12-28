import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { BalanceNode, BalanceView, BalanceWarning } from '../api.ts';
import { Info } from '../Info.tsx';
import { brl, parseBrl } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { Select } from '../Select.tsx';
import { Loading, Switch } from '../ui.tsx';
import { AlertIcon, ChevronDownIcon, ChevronRightIcon, IconButton, XIcon } from '../icons.tsx';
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
    case 'newAssets': return `${nameOf(w.nodeId)}: ${w.value} ${w.value === 1 ? 'ativo da lista ainda não tem' : 'ativos da lista ainda não têm'} posição.`;
    case 'amountBelowBuyOnly': return `O aporte não basta para equilibrar sem vender: faltam ${brl(w.value, hidden)}.`;
    case 'blockerZeroTarget': return `${nameOf(w.nodeId)} tem meta 0% e só vendendo zera.`;
    case 'unplaced': return `${brl(w.value, hidden)} não encontrou onde entrar${w.nodeId ? ` em ${nameOf(w.nodeId)}` : ''}.`;
    case 'capRedistributed': return `${nameOf(w.nodeId)} está no limite da meta.`;
  }
}

/** The share now and the target, then the share after. */
function Shares({ n }: { n: BalanceNode }) {
  return <span class="bal-pct muted">{num(n.currentPct)}% → {n.frozen ? '—' : `${num(n.targetPct)}%`}</span>;
}

function NameOf({ n, muted }: { n: BalanceNode; muted?: boolean }) {
  return (
    <span class={`c-name clip ${muted ? 'muted' : ''}`} data-tip={n.name}>
      {n.name}
      {n.isNew && <span class="muted fine"> · novo</span>}
      {n.frozen === 'avoid' && <span class="muted fine"> · fora da carteira</span>}
      {n.frozen === 'kept' && <span class="muted fine"> · ainda não vale</span>}
    </span>
  );
}

/** A line inside a class: what it gets follows the class. */
function SubRow({ n, hidden }: { n: BalanceNode; hidden: boolean }) {
  return (
    <div class="bal-cols bal-sub">
      <NameOf n={n} muted />
      <Shares n={n} />
      <Money value={n.buy} hidden={hidden} tone="good" label="Aportar" />
      <Money value={n.sell} hidden={hidden} tone="bad" label="Vender" />
      <span class="bal-pct bal-after" data-label="Depois">{num(n.afterPct)}%</span>
    </div>
  );
}

/** A class: the slider moves what it gets, and the free classes share what is left. */
function ClassRow({ n, hidden, open, onToggle, max, step, locked, onMove, onFree }: {
  n: BalanceNode; hidden: boolean; open: boolean; onToggle: () => void; max: number; step: number; locked: boolean; onMove: (cents: number) => void; onFree: () => void;
}) {
  const movable = takesMoney(n) && max > 0;
  return (
    <div class={`bal-cols bal-class ${locked ? 'locked' : ''}`}>
      <button class="bal-name" onClick={onToggle} aria-expanded={open}>
        <span class="c-chevron" aria-hidden="true">{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</span>
        <NameOf n={n} />
      </button>
      <Shares n={n} />
      <span class="bal-give" data-label="Aportar">
        {movable ? (
          <input
            type="range"
            aria-label={`Aporte em ${n.name}`}
            min={0}
            max={max}
            step={step}
            value={Math.min(n.buy, max)}
            aria-valuetext={brl(n.buy, hidden)}
            onInput={(e) => onMove(Number((e.currentTarget as HTMLInputElement).value))}
          />
        ) : <span class="bal-slot" />}
        <span class={`bal-money ${n.buy > 0 ? 'good-text' : 'muted'}`}>{n.buy > 0 ? brl(n.buy, hidden) : '—'}</span>
        <span class="bal-lock">{locked && <IconButton label="Soltar: volta a seguir o cálculo" onClick={onFree}><XIcon /></IconButton>}</span>
      </span>
      <Money value={n.sell} hidden={hidden} tone="bad" label="Vender" />
      <span class="bal-pct bal-after" data-label="Depois">{num(n.afterPct)}%</span>
    </div>
  );
}

function PlanHead() {
  return (
    <div class="bal-cols bal-head muted fine" aria-hidden="true">
      <span />
      <span class="bal-pct">Hoje → meta</span>
      <span class="bal-give" data-tip="Arraste para escolher quanto vai para a classe; as outras dividem o resto">Aportar</span>
      <span class="bal-money">Vender</span>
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
  const [sellTo, setSellTo] = useState<'edge' | 'target'>('edge');
  const [tab, setTab] = useState<Tab>('plan');
  const [open, setOpen] = useState<string | null>(null);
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
  if (!v) return <div class="panel"><Loading error={loaded.error} /></div>;
  const plan = editPlan(v, locks);
  const step = stepOf(plan.pool);
  const projection = v.projection;
  const shown = projection ? projection.points.filter((p) => p.month === 1 || p.month % (projection.points.length > 48 ? 12 : 6) === 0 || p.month === projection.reachedAt || p.month === projection.points.length) : [];
  const nameOf = (id: string | undefined) => v.classes.find((c) => c.id === id)?.name ?? 'A classe';
  const field = (label: string, value: string, set: (t: string) => void, placeholder: string, aria: string) => (
    <label class="field">
      <span class="muted">{label}</span>
      <input aria-label={aria} inputMode="decimal" placeholder={placeholder} value={value} onInput={(e) => set((e.currentTarget as HTMLInputElement).value)} />
    </label>
  );
  const tabs: Array<[Tab, string]> = [['plan', 'Plano'], ['projection', 'Projeção'], ['scenario', 'Metas por patrimônio']];
  const buyOnly = v.buyOnly;
  return (
    <div class="panel">
      <div class="panel-head">
        <h3>Aportar e rebalancear</h3>
        <Info
          label="Sobre aportar e rebalancear"
          tip={'O aporte primeiro equilibra: fecha as maiores diferenças até a meta, em reais, e elas diminuem juntas. Assim o maior desvio fica o menor possível para o valor. Quando tudo chega na meta, o que sobra se divide pelas metas, em todas as classes e dentro delas (ativos, ou os valores de uma divisão).\nArraste o aporte de uma classe para fixar o valor: as outras dividem o resto pela mesma regra.\nCom "Permitir vender", o que passou da meta (além da tolerância) e o que não é recomendado são vendidos, e o dinheiro entra no mesmo cálculo. Nenhuma linha compra e vende ao mesmo tempo.\nA projeção repete o plano todo mês, com o aporte mensal e o retorno ao ano. Todas as posições rendem o mesmo: ela mostra como os pesos se movem, não quanto você vai ganhar.'}
        />
      </div>
      <div class="alloc-params">
        {field('Aporte agora (R$)', amountText, setAmountText, '0,00', 'Aporte agora')}
        {field('Aporte por mês (R$)', monthlyText, setMonthlyText, v.params.monthly ? String(v.params.monthly / 100).replace('.', ',') : 'meta mensal', 'Aporte por mês')}
        {field('Tolerância (p.p.)', toleranceText, setToleranceText, '2', 'Tolerância')}
        <div class="field bal-sell">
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
          <span class="muted">Comprar</span>
          <strong class="good-text">{brl(plan.buy, hidden)}</strong>
          <span class="muted fine">
            {plan.edited ? (
              <>
                {plan.unplaced > 0 ? `${brl(plan.unplaced, hidden)} sem destino · ` : 'ajustado à mão · '}
                <button class="link" onClick={() => setLocks({})}>Voltar ao sugerido</button>
              </>
            ) : v.totals.phase2 > 0 ? `${brl(v.totals.phase1, hidden)} equilibrando, ${brl(v.totals.phase2, hidden)} de excedente` : 'tudo para equilibrar'}
          </span>
        </div>
        <div>
          <span class="muted">Vender</span>
          <strong class={v.totals.sell > 0 ? 'bad-text' : ''}>{brl(v.totals.sell, hidden)}</strong>
          <span class="muted fine">{sell ? `giro de ${num(v.totals.turnoverPct)}% do patrimônio` : 'venda desligada'}</span>
        </div>
        <div>
          <span class="muted">Distância das metas</span>
          <strong>{num(v.totals.distanceBefore)} → {num(plan.distanceAfter)} p.p.</strong>
          <span class="muted fine">maior desvio depois: {num(plan.worstAfter)} p.p.</span>
        </div>
        <div>
          <span class="muted">Sem vender</span>
          <strong>{buyOnly.blockers.length > 0 ? 'não dá' : buyOnly.contribution === 0 ? 'já está' : brl(buyOnly.contribution ?? 0, hidden)}</strong>
          <span class="muted fine">
            {buyOnly.blockers.length > 0 ? `${buyOnly.blockers.map((b) => b.name).join(', ')}: meta 0%` : buyOnly.months !== null ? `${buyOnly.months} ${buyOnly.months === 1 ? 'mês' : 'meses'} de aporte mensal` : 'aporte que deixa nada acima da meta'}
          </span>
        </div>
      </div>

      {v.warnings.length > 0 && (
        <ul class="bal-warnings">
          {v.warnings.map((w, i) => (
            <li key={`${w.code}${i}`}>
              <AlertIcon />
              <span>{warningText(w, nameOf, hidden)}</span>
            </li>
          ))}
        </ul>
      )}

      <div class="chips" role="tablist" aria-label="O que mostrar">
        {tabs.map(([key, label]) => (
          <button key={key} class={tab === key ? 'chip on' : 'chip'} role="tab" aria-selected={tab === key} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>

      {tab === 'plan' && (
        v.classes.length === 0 ? <div class="empty">Nenhuma classe na análise.</div> : (
          <div class="bal-table">
            <PlanHead />
            <ul class="rows tall">
              {plan.classes.map((c) => (
                <li key={c.id} class="expandable">
                  <ClassRow
                    n={c}
                    hidden={hidden}
                    open={open === c.id}
                    onToggle={() => setOpen(open === c.id ? null : c.id)}
                    max={maxFor(v, locks, c.id)}
                    step={step}
                    locked={c.id in locks}
                    onMove={(cents) => setLocks({ ...locks, [c.id]: Math.min(cents, maxFor(v, locks, c.id)) })}
                    onFree={() => { const next = { ...locks }; delete next[c.id]; setLocks(next); }}
                  />
                  {open === c.id && (
                    <div class="bal-children">
                      {c.children.length > 0 && <div class="muted fine bal-split">Por {c.split === 'Ativos' ? 'ativo' : c.split}</div>}
                      {c.children.map((x) => <SubRow key={x.id} n={x} hidden={hidden} />)}
                      {c.views.map((view) => (
                        <div key={view.dimension}>
                          <div class="muted fine bal-split">Mesmo valor visto por {view.dimension}</div>
                          {view.lines.map((x) => <SubRow key={x.id} n={x} hidden={hidden} />)}
                        </div>
                      ))}
                      {c.children.length === 0 && c.views.length === 0 && <div class="muted fine">Sem meta por ativo nem por divisão: o valor fica na classe.</div>}
                    </div>
                  )}
                </li>
              ))}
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
                {projection.reachedAt !== null ? `Todas as classes ficam a até ${num(v.params.tolerancePp)} p.p. da meta em ${projection.reachedAt} ${projection.reachedAt === 1 ? 'mês' : 'meses'} (${monthLabel(projection.reachedAt, now)}).` : `As classes não chegam a ${num(v.params.tolerancePp)} p.p. da meta em ${projection.points.length} meses.`}
                {projection.activations.map((a) => ` ${a.name} passa a valer em ${monthLabel(a.month, now)}.`).join('')}
                {projection.monthly <= 0 ? ' Sem aporte mensal: os pesos só mudam pelo retorno.' : ''}
                {` Aportado ${brl(projection.contributed, hidden)}${sell ? `, vendido ${brl(projection.sold, hidden)}` : ''}.`}
              </div>
              <div class="table-scroll">
                <table class="table">
                  <thead>
                    <tr>
                      <th>Mês</th>
                      <th>Patrimônio</th>
                      {projection.classes.map((c) => <th key={c.id}>{c.name}</th>)}
                      <th>Maior desvio</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((p) => (
                      <tr key={p.month}>
                        <td class="num">{monthLabel(p.month, now)}</td>
                        <td class="num">{brl(p.wealth, hidden)}</td>
                        {projection.classes.map((c) => <td key={c.id} class="num">{num(p.pct[c.id] ?? 0)}%</td>)}
                        <td class={p.worst <= v.params.tolerancePp ? 'num good-text' : 'num'}>{num(p.worst)} p.p.</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
    </div>
  );
}
