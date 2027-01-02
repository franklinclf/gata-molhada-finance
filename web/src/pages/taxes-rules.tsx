import type { TaxesView } from '../../../src/api/taxes.ts';
import { Panel } from '../ds.tsx';
import { brl, percent } from '../format.ts';
import { Info } from '../Info.tsx';
import { ScrollX } from '../ui.tsx';
import { RulesEditor } from './tax-rules-editor.tsx';
import { fullDay } from './taxes-common.tsx';

const rate = (r: number) => `${(r * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
const upTo = (limit: number | null) => (limit === null ? 'acima' : `até ${brl(limit)}`);

function RuleTable({ title, source, head, rows }: { title: string; source: string; head?: string[]; rows: Array<string[]> }) {
  return (
    <Panel title={title} actions={<a href={source} target="_blank" rel="noreferrer">Fonte</a>}>
      <ScrollX stickyFirst><table class="table tax">
        {head && <thead><tr>{head.map((h, i) => <th key={h} class={i ? 'num' : undefined}>{h}</th>)}</tr></thead>}
        <tbody>{rows.map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i} class={i ? 'num' : undefined}>{c}</td>)}</tr>)}</tbody>
      </table></ScrollX>
    </Panel>
  );
}

function securityRows(data: TaxesView): Array<string[]> {
  const fields = data.editable.securities;
  return [...new Set(fields.map((f) => f.group))].map((group) => {
    const of = (end: string) => fields.find((f) => f.group === group && f.path.endsWith(end))!.value;
    return [group, rate(of('.before') as number), `${fullDay(of('.from') as string)}: ${rate(of('.after') as number)}`];
  });
}

export function Rules({ data }: { data: TaxesView }) {
  const { rules: r, sources: s } = data;
  const reduction = (x: TaxesView['rules']['monthlyReduction']) => [
    [`Renda até ${brl(x.full)}`, `até ${brl(x.fullMax)}`],
    [`Renda até ${brl(x.partial)}`, `${brl(x.base)} − ${x.factor.toLocaleString('pt-BR', { maximumFractionDigits: 6 })} × renda`],
    ['Acima disso', 'sem redução'],
  ];
  const table = (t: TaxesView['rules']['monthly']) => t.map((b) => [upTo(b.upTo), rate(b.rate), brl(b.deduct)]);
  return (
    <div class="masonry tax-rules">
      <RuleTable title={`Tabela mensal de ${r.year}`} source={s.tables} head={['Base', 'Alíquota', 'Deduzir']} rows={table(r.monthly)} />
      <RuleTable title={`Tabela anual de ${r.year}`} source={s.tables} head={['Base', 'Alíquota', 'Deduzir']} rows={table(r.annual)} />
      <RuleTable title="Redução mensal" source={s.law15270} rows={reduction(r.monthlyReduction)} />
      <RuleTable title="Redução anual" source={s.law15270} rows={reduction(r.annualReduction)} />
      <RuleTable title="Deduções do ano" source={s.tables} rows={[['Desconto simplificado', `${percent(r.simplified.share)}, até ${brl(r.simplified.max)}`], ['Por dependente', brl(r.dependent)], ['Educação por pessoa', `até ${brl(r.educationPerPerson)}`], ['PGBL', `até ${percent(r.pensionShare)} da renda`], ['Saúde', 'sem limite']]} />
      <RuleTable title="Renda variável" source={s.law11033} rows={[['Ações, operação comum', rate(r.swingRate)], ['Isenção de ações', `vendas até ${brl(r.stockExemptSales)} no mês`], ['Day trade', rate(r.dayTradeRate)], ['Cotas de FII', rate(r.fundQuotaRate)], ['DARF', r.darf.variableIncome], ['DARF mínimo', brl(r.darfMinimum)]]} />
      <RuleTable title="Cripto e ganho de capital" source={s.faq} rows={[['Isenção de cripto', `vendas até ${brl(r.cryptoExemptSales)} no mês`], ...r.capitalGains.map((g) => [`Ganho ${upTo(g.upTo)}`, rate(g.rate)]), ['DARF', r.darf.capitalGains]]} />
      <RuleTable title={`Quem declara (limites de ${r.mustFile.referenceOf})`} source={s.who} rows={[['Rendimentos tributáveis', `acima de ${brl(r.mustFile.taxableIncome)}`], ['Isentos e exclusivos', `acima de ${brl(r.mustFile.exemptIncome)}`], ['Bens e direitos', `acima de ${brl(r.mustFile.assets)}`], ['Operações em bolsa', `acima de ${brl(r.mustFile.exchangeOperations)}`]]} />
      <RuleTable title="Títulos por data de emissão" source={s.law15588} head={['Título', 'Antes', 'Depois de']} rows={securityRows(data)} />
      <Panel title="Calendário" actions={<a href={s.carneLeao} target="_blank" rel="noreferrer">Fonte</a>}>
        <ul class="rows tall">{data.calendar.map((c) => <li key={c.label}><span class="muted tax-day">{fullDay(c.day)}</span><span class="grow">{c.label} <Info tip={c.detail} label={`Sobre ${c.label}`} /></span></li>)}</ul>
      </Panel>
      <RulesEditor data={data} />
      <Panel title="A confirmar">
        <ul class="rows">{r.unconfirmed.map((u) => <li key={u}><span class="grow">{u}</span></li>)}</ul>
      </Panel>
    </div>
  );
}
