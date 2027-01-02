import { buildPdf, type FixtureRun } from './fixture-pdf.ts';

/** An invented payslip laid out like the ones the parser reads. Every name, number and value is made up. */
export interface SlipRow {
  code: string;
  name: string;
  earning?: number;
  discount?: number;
}

export interface Slip {
  month?: string;
  paidOn?: string;
  dependents?: number;
  rows?: SlipRow[];
  /** Overrides the totals line, to build one that does not add up. */
  totals?: [number, number, number];
  /** Lines drawn on a second page, with the totals. */
  twoPages?: boolean;
  title?: string;
}

const money = (cents: number): string => (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });

export const CLOSING: SlipRow[] = [
  { code: '0010', name: 'Salário Base', earning: 800_000 },
  { code: '3049', name: 'Prêmio Exemplo', earning: 10_000 },
  { code: '2821', name: 'Adiant Quinzenal', discount: 300_000 },
  { code: '5500', name: 'IR Retido', discount: 90_000 },
  { code: '5560', name: 'INSS', discount: 70_000 },
  { code: '5594', name: 'Prev. Privada Básica - PGBL', discount: 20_000 },
  { code: '5811', name: 'Assist Médica', discount: 5_000 },
  { code: '5610', name: 'Vale Refeição', discount: 3_000 },
];

export function payslipPdf(slip: Slip = {}): Uint8Array {
  const rows = slip.rows ?? CLOSING;
  const sum = (key: 'earning' | 'discount'): number => rows.reduce((s, r) => s + (r[key] ?? 0), 0);
  const [earnings, discounts, net] = slip.totals ?? [sum('earning'), sum('discount'), sum('earning') - sum('discount')];
  const run = (x: number, y: number, text: string): FixtureRun => ({ x, y, text, size: 8 });
  const head = [
    run(210, 794, slip.title ?? 'Demonstrativo de Pagamento'),
    run(200, 750, 'EMPRESA'), run(480, 750, 'CNPJ'),
    run(21, 736, 'Empresa Exemplo Ltda'), run(421, 736, '11.222.333/0001-44'),
    run(45, 720, 'ESTAB'), run(130, 720, 'CR'), run(290, 720, 'FUNÇÃO'), run(510, 720, 'DEP'), run(545, 720, 'FILH'),
    run(21, 706, '1'), run(101, 706, '100'), run(181, 706, 'Cargo Exemplo'), run(501, 706, String(slip.dependents ?? 1)), run(541, 706, '0'),
    run(80, 660, 'REFERÊNCIA'), run(230, 660, 'BCO'),
    run(21, 646, slip.month ?? '31/março/2026'), run(201, 646, '000'),
    run(50, 630, 'DATA DE PAGAMENTO'), run(370, 630, 'SALÁRIO'),
    run(21, 616, slip.paidOn ?? '30/03/2026'), run(201, 616, '1,00/MÊS'),
    run(100, 570, 'CONTA'), run(260, 570, 'QTDE'), run(340, 570, 'VENCIMENTOS'), run(450, 570, 'DESCONTOS'),
  ];
  const body = rows.flatMap((r, i) => {
    const y = 540 - i * 14;
    const amount = r.earning !== undefined ? run(341, y, money(r.earning)) : run(451, y, money(r.discount ?? 0));
    return [run(21, y, `${r.code} ${r.name}`), ...(r.code === '0010' ? [run(261, y, '200')] : []), amount];
  });
  const bases = [run(35, 300, '----- BASE / OUTROS -----'), run(21, 286, '5501 Base IR'), run(451, 286, '1.234,56')];
  const totals = [
    run(220, 150, 'VENCIMENTOS'), run(340, 150, 'DESCONTOS'), run(450, 150, 'LÍQUIDO'),
    run(60, 135, 'TOTAIS'), run(221, 135, money(earnings)), run(341, 135, money(discounts)), run(451, 135, money(net)),
  ];
  return buildPdf(slip.twoPages ? [{ runs: [...head, ...body, ...bases] }, { runs: [run(21, 796, '8200 INSS Empregador'), run(451, 796, '9,99'), ...totals] }] : [{ runs: [...head, ...body, ...bases, ...totals] }]);
}
