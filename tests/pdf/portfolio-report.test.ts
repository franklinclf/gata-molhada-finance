import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPdf } from '../../src/pdf/reader.ts';
import { cleanLine, isPortfolioReport, parsePortfolioReport, parsePortfolioReportLines, statusOf } from '../../src/pdf/portfolio-report.ts';
import { REPORT_LINES } from './portfolio-report-fixture.ts';
import { Page, pdfOf } from './statements.ts';

test('cleanLine spells out ligatures and collapses spaces', () => {
  assert.equal(cleanLine('  Aﬁrma  ﬂuxo '), 'Afirma fluxo');
});

test('statusOf reads the status words, whole or cut by a line break', () => {
  assert.equal(statusOf('Carteira recomendada'), 'recommended');
  assert.equal(statusOf('recomendada'), 'recommended');
  assert.equal(statusOf('Fora da carteira'), 'avoid');
  assert.equal(statusOf('Lista aprovada'), 'approved');
  assert.equal(statusOf('algo'), null);
});

test('the profile, month, base day and wealth come from the cover and the summary, not the name', () => {
  const report = parsePortfolioReportLines(REPORT_LINES);
  assert.equal(report.profile, 'Moderado | Acumulação');
  assert.equal(report.month, '2026-03');
  assert.equal(report.baseDay, '2026-03-02');
  assert.equal(report.wealth, 20000000);
  assert.ok(!JSON.stringify(report).includes('Fulano'));
});

test('the class table is read with value, share, target and orientation', () => {
  const { classes } = parsePortfolioReportLines(REPORT_LINES);
  assert.deepEqual(classes.map((c) => c.name), ['Renda Fixa', 'Ações Brasil', 'Fundos Imobiliários', 'Internacional']);
  assert.deepEqual(classes[0], { name: 'Renda Fixa', value: 10000000, pct: 50, targetPct: 53.3, orientation: 'continue' });
  assert.equal(classes[1]!.orientation, 'stop');
});

test('the rules of the report are read from the prose', () => {
  const { rules } = parsePortfolioReportLines(REPORT_LINES);
  assert.deepEqual(rules.baseTargets, [
    { className: 'Renda Fixa', pct: 40 },
    { className: 'Ações Brasil', pct: 20 },
    { className: 'Fundos Imobiliários', pct: 15 },
    { className: 'Internacional', pct: 25 },
  ]);
  assert.deepEqual(rules.minWealth, [{ className: 'Internacional', wealth: 30000000 }]);
});

test('fixed income is split by indexer and by issuer', () => {
  const { fixedIncome } = parsePortfolioReportLines(REPORT_LINES);
  assert.deepEqual(fixedIncome.indexers.map((s) => [s.name, s.targetPct]), [['Pós-fixado', 50], ['Inflação', 50]]);
  assert.deepEqual(fixedIncome.issuers.map((s) => [s.name, s.value]), [['Bancos grandes', 7000000], ['Bancos médios', 3000000]]);
});

test('stocks join cells the line break cut and merge the assets still missing', () => {
  const { assets } = parsePortfolioReportLines(REPORT_LINES);
  const stocks = assets.filter((a) => a.className === 'Ações Brasil');
  assert.deepEqual(stocks.map((a) => a.code), ['AAAA3', 'BBBB4', 'CCCC3', 'DDDD3']);
  const bbbb = stocks.find((a) => a.code === 'BBBB4')!;
  assert.equal(bbbb.segment, 'Motores e Compressores');
  assert.equal(bbbb.status, 'recommended');
  assert.equal(bbbb.weightPct, 30);
  assert.equal(stocks.find((a) => a.code === 'CCCC3')!.status, 'avoid');
  assert.equal(stocks.find((a) => a.code === 'CCCC3')!.weightPct, null);
  const missing = stocks.find((a) => a.code === 'DDDD3')!;
  assert.deepEqual([missing.segment, missing.weightPct, missing.value, missing.status], ['Energia', 20, null, 'recommended']);
});

test('real estate funds take the weight from the recommended composition', () => {
  const { assets } = parsePortfolioReportLines(REPORT_LINES);
  const funds = assets.filter((a) => a.className === 'Fundos Imobiliários');
  assert.deepEqual(funds.map((a) => [a.code, a.segment, a.status, a.weightPct]), [
    ['FFFF11', 'Logística', 'recommended', 60],
    ['GGGG11', 'Papel', 'avoid', null],
    ['HHHH11', 'Shoppings', 'recommended', 40],
  ]);
});

test('attention items and the action plan are read', () => {
  const report = parsePortfolioReportLines(REPORT_LINES);
  assert.deepEqual(report.attention, [{ code: 'CCCC3', value: 1000000, reason: 'Fora da carteira recomendada, sem peso-alvo' }]);
  assert.deepEqual(report.actionPlan, [
    { className: 'Renda Fixa', per1000: 70000, gap: 666600 },
    { className: 'Fundos Imobiliários', per1000: 30000, gap: 0 },
  ]);
  assert.deepEqual(report.warnings, []);
});

test('a report without the class table warns instead of guessing', () => {
  const report = parsePortfolioReportLines(['Um texto qualquer', 'sem tabelas']);
  assert.equal(report.classes.length, 0);
  assert.equal(report.warnings.length >= 1, true);
});

test('a PDF drawn with these lines is read end to end', () => {
  const page = new Page();
  REPORT_LINES.forEach((line, index) => page.put(40, 800 - index * 12, line));
  const doc = readPdf(pdfOf([page]));
  assert.equal(isPortfolioReport(doc), true);
  const report = parsePortfolioReport(doc);
  assert.equal(report.classes.length, 4);
  assert.equal(report.assets.length, 7);
});
