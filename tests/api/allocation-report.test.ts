import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readReportFile, reviewReport } from '../../src/api/allocation-report.ts';
import { savePlan, type Plan } from '../../src/api/allocation.ts';
import { parsePortfolioReportLines } from '../../src/pdf/portfolio-report.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';
import { REPORT_LINES } from '../pdf/portfolio-report-fixture.ts';
import { Page, pdfOf } from '../pdf/statements.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-16T15:00:00Z');
const store = () => openSqliteStore(':memory:', MIGRATIONS);

const PLAN: Plan = {
  classes: [
    { id: 'cfix', name: 'Renda Fixa', targetPct: 40, capPct: null, minWealth: null, outside: false, autoKind: 'Renda fixa', dimensions: [{ id: 'dind', name: 'Indexador', auto: 'indexer', values: [{ id: 'vpos', name: 'Pós-fixado', targetPct: 40, aliases: [] }] }] },
    { id: 'cact', name: 'Ações Brasil', targetPct: 20, capPct: null, minWealth: null, outside: false, autoKind: 'Ações', dimensions: [{ id: 'dsec', name: 'Setor', auto: null, values: [{ id: 'vban', name: 'Bancos', targetPct: null, aliases: [] }] }] },
  ],
  positions: {},
  assets: [
    { id: 'aaaa', classId: 'cact', code: 'AAAA3', name: null, status: 'approved', weightPct: null, values: { dsec: 'vban' } },
    { id: 'zzzz', classId: 'cact', code: 'ZZZZ3', name: null, status: 'recommended', weightPct: 5, values: {} },
  ],
};

test('an empty plan sees everything as new and the report checks out', () => {
  const review = reviewReport(store(), parsePortfolioReportLines(REPORT_LINES));
  assert.equal(review.classes.every((c) => c.change === 'new' && c.planClassId === null), true);
  assert.equal(review.assets.length, 7);
  assert.deepEqual(review.checks.filter((c) => !c.ok).map((c) => c.label), [], 'every check passes on a consistent report');
});

test('the recomputed adjusted targets are compared with the Meta column', () => {
  const lines = REPORT_LINES.map((l) => (l.startsWith('Renda Fixa R$ 100.000,00') ? 'Renda Fixa R$ 100.000,00 50,0% 60,0% Continuar aportando' : l));
  const review = reviewReport(store(), parsePortfolioReportLines(lines));
  const failed = review.checks.filter((c) => !c.ok);
  assert.equal(failed.length >= 1, true);
  assert.match(failed.map((c) => c.detail).join(' '), /Renda Fixa: relatório 60%, cálculo 53\.33%/);
});

test('against an existing plan it tells what is the same, what changes and what is no longer in the report', () => {
  const s = store();
  assert.ok(savePlan(s, PLAN, NOW).ok);
  const review = reviewReport(s, parsePortfolioReportLines(REPORT_LINES));
  const rf = review.classes.find((c) => c.name === 'Renda Fixa')!;
  assert.deepEqual([rf.planClassId, rf.change, rf.current?.targetPct, rf.proposed.targetPct], ['cfix', 'same', 40, 40]);
  assert.equal(review.classes.find((c) => c.name === 'Ações Brasil')!.change, 'same');
  assert.equal(review.classes.find((c) => c.name === 'Fundos Imobiliários')!.change, 'new');
  const aaaa = review.assets.find((a) => a.code === 'AAAA3')!;
  assert.deepEqual([aaaa.change, aaaa.current?.status, aaaa.status, aaaa.weightPct], ['changed', 'approved', 'recommended', 50]);
  assert.equal(review.assets.find((a) => a.code === 'BBBB4')!.change, 'new');
  assert.deepEqual(review.missing, [{ className: 'Ações Brasil', assetId: 'zzzz', code: 'ZZZZ3' }]);
  const pos = review.values.find((v) => v.kind === 'indexer' && v.name === 'Pós-fixado')!;
  assert.deepEqual([pos.known, pos.current, pos.proposed, pos.change], [true, 40, 50, 'changed']);
  assert.equal(review.values.find((v) => v.kind === 'indexer' && v.name === 'Inflação')!.known, false);
});

test('a sector target is the sum of the weights of the recommended assets in it', () => {
  const lines = [...REPORT_LINES];
  const review = reviewReport(store(), parsePortfolioReportLines(lines));
  const sector = review.values.filter((v) => v.kind === 'segment' && v.className === 'Ações Brasil');
  assert.deepEqual(sector.map((v) => [v.name, v.proposed]), [['Bancos', 50], ['Motores e Compressores', 30], ['Energia', 20]]);
});

test('reviewing writes nothing', () => {
  const s = store();
  reviewReport(s, parsePortfolioReportLines(REPORT_LINES));
  assert.equal(s.getSetting('allocation_plan'), null);
});

test('the upload reads a report PDF and refuses other files with a clear message', () => {
  const page = new Page();
  REPORT_LINES.forEach((line, index) => page.put(40, 800 - index * 12, line));
  const ok = readReportFile(store(), pdfOf([page]));
  assert.ok(ok.ok);
  assert.equal(ok.value.classes.length, 4);
  assert.ok(!JSON.stringify(ok.value).includes('Fulano'), 'the client name never leaves the reader');
  const other = new Page();
  other.put(40, 800, 'Fatura do cartão');
  const refused = readReportFile(store(), pdfOf([other]));
  assert.deepEqual(refused.ok ? null : [refused.status, refused.error], [422, 'unknown_layout']);
  const notPdf = readReportFile(store(), new Uint8Array([1, 2, 3]));
  assert.deepEqual(notPdf.ok ? null : [notPdf.status, notPdf.error], [422, 'unreadable_pdf']);
  assert.equal(readReportFile(store(), new Uint8Array()).ok, false);
});
