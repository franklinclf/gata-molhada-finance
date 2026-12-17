import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readReportFile } from '../../src/api/allocation-report.ts';
import { cleanQualitative, cleanStructure, type ReportAi } from '../../src/ai/report-reading.ts';
import type { AiClient, ChatOptions } from '../../src/ai/openrouter.ts';
import { redactLines } from '../../src/pdf/portfolio-report.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import { REPORT_LINES } from '../pdf/portfolio-report-fixture.ts';
import { Page, pdfOf } from '../pdf/statements.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-17T15:00:00Z');
const store = () => openSqliteStore(':memory:', MIGRATIONS);

const pdfOfLines = (lines: string[]) => {
  const page = new Page();
  lines.forEach((line, index) => page.put(40, 800 - index * 12, line));
  return pdfOf([page]);
};

const QUALITATIVE = {
  summary: 'A carteira está concentrada em renda fixa.',
  goals: [{ title: 'Chegar a 25% em Internacional', text: 'A meta vale a partir de R$ 300.000,00.', className: 'Internacional', targetPct: 25 }],
  recommendations: [{ title: 'Continuar aportando em Renda Fixa', text: 'Falta para a meta.', className: 'Renda Fixa', priority: 'high', assets: ['AAAA3'] }, { title: '', text: 'sem título', className: null, priority: 'urgent', assets: [] }],
  insights: [{ title: 'Concentração', text: 'Metade da carteira está em renda fixa.' }],
  tips: [{ title: 'Aporte todo mês', text: 'Regularidade vale mais que timing.' }],
  risks: [{ title: 'CCCC3 fora da carteira', text: 'Sem peso-alvo.' }],
  classes: [{ name: 'Renda Fixa', analysis: 'Abaixo da meta.', orientation: 'continue' }],
};

const fake = (answers: Array<unknown | Error>, seen: ChatOptions[] = []): ReportAi => {
  let call = 0;
  const client: AiClient = async (options) => {
    seen.push(options);
    const answer = answers[Math.min(call++, answers.length - 1)];
    if (answer instanceof Error) throw answer;
    return { content: JSON.stringify(answer), promptTokens: 1, completionTokens: 1, costUsd: 0.01, latencyMs: 1 };
  };
  return { client, models: ['m1'], monthlyBudgetUsd: 5 };
};

test('what the adviser says is read by the model, from text without the client name, and kept with the report', async () => {
  const s = store();
  const seen: ChatOptions[] = [];
  const result = await readReportFile(s, pdfOfLines(REPORT_LINES), NOW, fake([QUALITATIVE], seen));
  assert.ok(result.ok);
  assert.equal(seen.length, 1, 'the tables add up, so only the comments are asked');
  assert.ok(!seen[0]!.user.includes('Fulano') && !seen[0]!.user.includes('Tal'), 'the name is not sent');
  assert.ok(seen[0]!.user.includes('[cliente]'), 'the cover line keeps its place with the name replaced');
  const q = result.value.review.qualitative!;
  assert.equal(q.summary, 'A carteira está concentrada em renda fixa.');
  assert.deepEqual(q.goals.map((g) => [g.className, g.targetPct]), [['Internacional', 25]]);
  assert.deepEqual(q.recommendations.map((r) => [r.title, r.priority, r.assets]), [['Continuar aportando em Renda Fixa', 'high', ['AAAA3']]], 'an item with no title is dropped');
  assert.deepEqual(result.value.ai, { asked: true, costUsd: 0.01, note: null });
  assert.equal(result.value.review.source, 'deterministic');
  const saved = JSON.parse(s.listAllocationReports()[0]!.data) as { qualitative: unknown };
  assert.ok(saved.qualitative);
  assert.ok(!JSON.stringify(saved).includes('Fulano'));
  assert.equal(s.aiSpent('2026-12'), 0.01);
});

test('when the fixed reader does not add up, the model reads the tables too and the checks run over its numbers', async () => {
  const s = store();
  const structure = {
    profile: 'Moderado | Acumulação', month: '2026-12', baseDay: '2026-12-14', wealth: 1000,
    baseTargets: [{ className: 'Renda Fixa', pct: 60 }, { className: 'Ações', pct: 40 }], minWealth: [], caps: [],
    classes: [{ name: 'Renda Fixa', value: 600, pct: 60, targetPct: 60, orientation: 'continue' }, { name: 'Ações', value: 400, pct: 40, targetPct: 40, orientation: null }],
    indexers: [], issuers: [],
    assets: [{ className: 'Ações', code: 'zzzz3', segment: 'Bancos', status: 'recommended', weightPct: 100, value: 400 }, { className: 'Ações', code: 'bad code!', segment: null, status: 'recommended', weightPct: 5, value: null }],
    attention: [], actionPlan: [],
  };
  const seen: ChatOptions[] = [];
  const layout = ['Relatório de carteira', 'Cliente: Fulano de Tal', 'Texto sobre a alocação da carteira. '.repeat(30)];
  const result = await readReportFile(s, pdfOfLines(layout), NOW, fake([QUALITATIVE, structure], seen));
  assert.ok(result.ok, 'an unknown layout is accepted when the model can read it');
  assert.equal(seen.length, 2);
  assert.ok(!seen[0]!.user.includes('Fulano'), 'a labeled name is taken out too');
  const review = result.value.review;
  assert.equal(review.source, 'ai');
  assert.deepEqual(review.classes.map((c) => [c.name, c.proposed.targetPct]), [['Renda Fixa', 60], ['Ações', 40]]);
  assert.deepEqual(review.assets.map((a) => [a.code, a.weightPct]), [['ZZZZ3', 100]], 'a row that is not a code is dropped');
  assert.match(review.warnings.join(' '), /lidas pela IA/);
  assert.equal(review.checks.every((c) => c.ok), true, `${review.checks.filter((c) => !c.ok).map((c) => c.detail)}`);
});

test('a model that fails or is over budget never fails the upload, and says why', async () => {
  const s = store();
  const down = await readReportFile(s, pdfOfLines(REPORT_LINES), NOW, fake([new Error('boom')]));
  assert.ok(down.ok);
  assert.equal(down.value.review.qualitative, null);
  assert.equal(down.value.ai.note, 'O modelo de IA não respondeu.');
  assert.equal(down.value.review.classes.length, 4, 'the fixed reader result is still there');
  const broke = await readReportFile(s, pdfOfLines(REPORT_LINES), NOW, { ...fake([QUALITATIVE]), monthlyBudgetUsd: 0 });
  assert.ok(broke.ok);
  assert.equal(broke.value.ai.note, 'O limite de gasto com IA do mês foi atingido.');
  const none = await readReportFile(s, pdfOfLines(REPORT_LINES), NOW);
  assert.ok(none.ok);
  assert.deepEqual(none.value.ai, { asked: false, costUsd: 0, note: null });
});

test('the answers are cleaned: wrong shapes and out-of-range numbers are dropped', () => {
  assert.equal(cleanQualitative(null), null);
  assert.equal(cleanQualitative({ summary: '', goals: [], recommendations: [], insights: [], tips: [], risks: [], classes: [] }), null);
  assert.equal(cleanQualitative({ goals: [{ title: 'a', text: 'b', targetPct: 400 }] })!.goals[0]!.targetPct, null);
  assert.equal(cleanStructure({ classes: [] }), null);
  assert.equal(cleanStructure({ classes: [{ name: 'A', value: 'x', pct: 1, targetPct: 1 }] }), null);
});

test('the redaction takes out the name, documents, e-mail and phone', () => {
  const out = redactLines(['Maria Souza Lima - Moderado | Acumulação', 'Maria pediu: CPF 123.456.789-09, maria@exemplo.com, (11) 91234-5678, Souza Lima.', 'Limitada não muda']);
  assert.deepEqual(out, ['[cliente] - Moderado | Acumulação', '[cliente] pediu: CPF [documento], [e-mail], [telefone], [cliente] [cliente].', 'Limitada não muda']);
});
