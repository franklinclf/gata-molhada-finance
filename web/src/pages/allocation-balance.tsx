import { useState } from 'preact/hooks';
import { api } from '../api.ts';
import type { BalanceNode, BalanceView, BalanceWarning } from '../api.ts';
import { Info } from '../Info.tsx';
import { brl, parseBrl } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { Select } from '../Select.tsx';
import { Loading, Switch } from '../ui.tsx';
import { AlertIcon, ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronRightIcon } from '../icons.tsx';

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

/** One row of the plan: name, share now and target, what is bought to balance, what is bought beyond that, what is sold, share after. */
function Row({ n, hidden, depth = 0, open, onToggle }: { n: BalanceNode; hidden: boolean; depth?: number; open?: boolean; onToggle?: () => void }) {
  const expandable = onToggle !== undefined;
  const label = (
    <>
      <span class={`c-name clip ${depth > 0 ? 'muted' : ''}`} data-tip={n.name}>
        {n.name}
        {n.isNew && <span class="muted fine"> · novo</span>}
        {n.frozen === 'avoid' && <span class="muted fine"> · fora da carteira</span>}
        {n.frozen === 'kept' && <span class="muted fine"> · ainda não vale</span>}
      </span>
      <span class="bal-pct muted">{num(n.currentPct)}% → {n.frozen ? '—' : `${num(n.targetPct)}%`}</span>
      <Money value={n.phase1} hidden={hidden} tone="good" label="Equilibrar" />
      <Money value={n.phase2} hidden={hidden} tone="good" label="Excedente" />
      <Money value={n.sell} hidden={hidden} tone="bad" label="Vender" />
      <span class="bal-pct bal-after">{num(n.afterPct)}%</span>
      <span class="c-chevron" aria-hidden="true">{expandable ? open ? <ChevronDownIcon /> : <ChevronRightIcon /> : null}</span>
    </>
  );
  return expandable ? (
    <button class="row-btn bal-cols" onClick={onToggle} aria-expanded={open}>{label}</button>
  ) : (
    <div class={`bal-cols bal-sub depth-${depth}`}>{label}</div>
  );
}

function PlanHead() {
  return (
    <div class="bal-cols bal-head muted fine" aria-hidden="true">
      <span />
      <span class="bal-pct">Hoje → meta</span>
      <span class="bal-money" data-tip="Compra que leva o que está abaixo da meta até ela">Equilibrar</span>
      <span class="bal-money" data-tip="O que sobra depois de tudo na meta, dividido pelas metas">Excedente</span>
      <span class="bal-money">Vender</span>
      <span class="bal-pct bal-after">Depois</span>
      <span />
    </div>
  );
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
  const v: BalanceView | null = loaded.data;
  if (!v) return <div class="panel"><Loading error={loaded.error} /></div>;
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
          tip={'O aporte primeiro equilibra: vai para o que está mais abaixo da meta. Quando tudo chega na meta, o que sobra se divide pelas metas, em todas as classes e dentro delas (ativos, ou os valores de uma divisão).\nCom "Permitir vender", o que passou da meta (além da tolerância) e o que não é recomendado são vendidos, e o dinheiro entra no mesmo cálculo. Nenhuma linha compra e vende ao mesmo tempo.\nA projeção repete o plano todo mês, com o aporte mensal e o retorno ao ano. Todas as posições rendem o mesmo: ela mostra como os pesos se movem, não quanto você vai ganhar.'}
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
          <strong class="good-text">{brl(v.totals.buy, hidden)}</strong>
          <span class="muted fine">{v.totals.phase2 > 0 ? `${brl(v.totals.phase1, hidden)} equilibrando, ${brl(v.totals.phase2, hidden)} de excedente` : 'tudo para equilibrar'}</span>
        </div>
        <div>
          <span class="muted">Vender</span>
          <strong class={v.totals.sell > 0 ? 'bad-text' : ''}>{brl(v.totals.sell, hidden)}</strong>
          <span class="muted fine">{sell ? `giro de ${num(v.totals.turnoverPct)}% do patrimônio` : 'venda desligada'}</span>
        </div>
        <div>
          <span class="muted">Distância das metas</span>
          <strong>{num(v.totals.distanceBefore)} → {num(v.totals.distanceAfter)} p.p.</strong>
          <span class="muted fine">parte que ainda tem de mudar de mãos</span>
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
              {v.classes.map((c) => (
                <li key={c.id} class="expandable">
                  <Row n={c} hidden={hidden} open={open === c.id} onToggle={() => setOpen(open === c.id ? null : c.id)} />
                  {open === c.id && (
                    <div class="bal-children">
                      {c.children.length > 0 && <div class="muted fine bal-split">Por {c.split === 'Ativos' ? 'ativo' : c.split}</div>}
                      {c.children.map((x) => <Row key={x.id} n={x} hidden={hidden} depth={1} />)}
                      {c.views.map((view) => (
                        <div key={view.dimension}>
                          <div class="muted fine bal-split">Mesmo valor visto por {view.dimension}</div>
                          {view.lines.map((x) => <Row key={x.id} n={x} hidden={hidden} depth={1} />)}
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
