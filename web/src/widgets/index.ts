import type { FunctionComponent } from 'preact';
import type { LayoutItem, WidgetId } from '../api.ts';
import type { Pixels, SizeClass } from '../grid.ts';
import { BalancesWidget } from './balances.tsx';
import { BudgetWidget } from './budget.tsx';
import { CardsWidget } from './cards.tsx';
import { CashflowWidget } from './cashflow.tsx';
import { FindingsWidget } from './findings.tsx';
import { FreshnessWidget } from './freshness.tsx';
import { InstallmentsWidget } from './installments.tsx';
import { InvestmentsWidget } from './investments.tsx';
import { CalendarWidget } from './calendar.tsx';
import { GoalsWidget } from './goals.tsx';
import { NetWorthWidget } from './networth.tsx';
import { OutlookWidget } from './outlook.tsx';
import { RecentWidget } from './recent.tsx';
import { ReviewWidget } from './review.tsx';
import { SummaryWidget } from './summary.tsx';
import { TrendWidget } from './trend.tsx';
import { SpendingWidget } from './spending.tsx';
import { InvAllocWidget, InvConcentrationWidget, InvCostsWidget, InvEvolutionWidget, InvLadderWidget, InvMaturitiesWidget, InvMonthsWidget, InvNetWidget, InvPositionsWidget, InvResultWidget, InvTotalWidget } from './invest.tsx';

export interface WidgetProps {
  item: LayoutItem;
  now: Date;
  hidden: boolean;
  size: SizeClass;
  /** The widget's size on screen, to give a chart the height it has room for. Unknown on the phone stack. */
  pixels?: Pixels | undefined;
  /** Settings of this widget instance, saved with the layout. */
  config: Record<string, string>;
  setConfig: (patch: Record<string, string>) => void;
}

export const WIDGETS: Record<WidgetId, { title: string; component: FunctionComponent<WidgetProps> }> = {
  outlook: { title: 'Mês em curso', component: OutlookWidget },
  balances: { title: 'Saldo em contas', component: BalancesWidget },
  cards: { title: 'Cartões e faturas', component: CardsWidget },
  cashflow: { title: 'Fluxo de caixa', component: CashflowWidget },
  spending: { title: 'Gastos', component: SpendingWidget },
  installments: { title: 'Parcelas', component: InstallmentsWidget },
  budget: { title: 'Orçamento', component: BudgetWidget },
  goals: { title: 'Metas', component: GoalsWidget },
  summary: { title: 'Entrou menos saiu', component: SummaryWidget },
  calendar: { title: 'Calendário', component: CalendarWidget },
  trend: { title: 'Maiores altas', component: TrendWidget },
  review: { title: 'Para revisar', component: ReviewWidget },
  networth: { title: 'Patrimônio', component: NetWorthWidget },
  investments: { title: 'Investimentos', component: InvestmentsWidget },
  recent: { title: 'Transações recentes', component: RecentWidget },
  freshness: { title: 'Atualização das fontes', component: FreshnessWidget },
  findings: { title: 'Para conferir', component: FindingsWidget },
  'inv-total': { title: 'Carteira', component: InvTotalWidget },
  'inv-evolution': { title: 'Evolução', component: InvEvolutionWidget },
  'inv-net': { title: 'Aporte líquido', component: InvNetWidget },
  'inv-costs': { title: 'Custos para informar', component: InvCostsWidget },
  'inv-alloc': { title: 'Alocação', component: InvAllocWidget },
  'inv-concentration': { title: 'Concentração', component: InvConcentrationWidget },
  'inv-months': { title: 'Aplicações por mês', component: InvMonthsWidget },
  'inv-positions': { title: 'Posições', component: InvPositionsWidget },
  'inv-result': { title: 'Resultado por posição', component: InvResultWidget },
  'inv-ladder': { title: 'Escada de vencimentos', component: InvLadderWidget },
  'inv-maturities': { title: 'Próximos vencimentos', component: InvMaturitiesWidget },
};
