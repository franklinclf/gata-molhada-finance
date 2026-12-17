import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { MAX_REPORT_BYTES, applyReport, compareReports, editReport, readReportFile, reportTimeline, reviewReport, reviewSaved } from '../../src/api/allocation-report.ts';
import { readPlan, savePlan, type Plan } from '../../src/api/allocation.ts';
import { apiRoute } from '../../src/api/routes.ts';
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

test('each class carries the row of the report table next to the target the plan would get', () => {
  const review = reviewReport(store(), parsePortfolioReportLines(REPORT_LINES));
  const rf = review.classes.find((c) => c.name === 'Renda Fixa')!;
  assert.deepEqual(rf.reported, { value: 10000000, pct: 50, adjustedTargetPct: 53.3, orientation: 'continue' });
  assert.equal(rf.proposed.targetPct, 40, 'the plan keeps the official target; the report prints the adjusted one');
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

const pdfOfReport = () => {
  const page = new Page();
  REPORT_LINES.forEach((line, index) => page.put(40, 800 - index * 12, line));
  return pdfOf([page]);
};

test('the upload reads a report PDF, keeps the figures only, and refuses other files with a clear message', async () => {
  const s = store();
  const ok = await readReportFile(s, pdfOfReport(), NOW);
  assert.ok(ok.ok);
  assert.equal(ok.value.review.classes.length, 4);
  const saved = s.listAllocationReports();
  assert.equal(saved.length, 1);
  assert.equal(saved[0]!.id, ok.value.id);
  assert.ok(!saved[0]!.data.includes('Fulano'), 'the client name is never kept');
  assert.equal(s.getSetting('allocation_plan'), null, 'reading does not touch the plan');
  const other = new Page();
  other.put(40, 800, 'Fatura do cartão');
  const refused = await readReportFile(s, pdfOf([other]), NOW);
  assert.deepEqual(refused.ok ? null : [refused.status, refused.error], [422, 'unknown_layout']);
  const notPdf = await readReportFile(s, new Uint8Array([1, 2, 3]), NOW);
  assert.deepEqual(notPdf.ok ? null : [notPdf.status, notPdf.error], [422, 'unreadable_pdf']);
  assert.equal((await readReportFile(s, new Uint8Array(), NOW)).ok, false);
  assert.equal(s.listAllocationReports().length, 1, 'a refused file leaves nothing behind');
});

const upload = async (s: ReturnType<typeof store>) => {
  const r = await readReportFile(s, pdfOfReport(), NOW);
  assert.ok(r.ok);
  return r.value.id;
};

test('applying by section changes only that section and records what was applied', async () => {
  const s = store();
  assert.ok(savePlan(s, PLAN, NOW).ok);
  const id = await upload(s);
  const classesOnly = applyReport(s, id, { sections: ['classes'] }, NOW);
  assert.ok(classesOnly.ok);
  assert.equal(classesOnly.value.applied.classes, 2, 'two classes are new, two were the same');
  const plan = readPlan(s);
  assert.deepEqual(plan.classes.map((c) => c.name), ['Renda Fixa', 'Ações Brasil', 'Fundos Imobiliários', 'Internacional']);
  assert.deepEqual(plan.classes.find((c) => c.name === 'Internacional')!.minWealth, 30000000);
  assert.equal(plan.classes.find((c) => c.name === 'Fundos Imobiliários')!.autoKind, 'Fundos imobiliários');
  assert.equal(plan.assets!.length, 2, 'assets were not part of it');
  assert.equal(plan.classes.find((c) => c.id === 'cfix')!.dimensions[0]!.values[0]!.targetPct, 40, 'nor were the targets of the values');
  assert.deepEqual(s.getAllocationReport(id)!.appliedSections, ['classes']);
});

test('applying values and assets sets targets, weights and sectors, and takes out only the assets the owner marked', async () => {
  const s = store();
  assert.ok(savePlan(s, PLAN, NOW).ok);
  const id = await upload(s);
  assert.ok(applyReport(s, id, { sections: ['classes'] }, NOW).ok);
  const done = applyReport(s, id, { sections: ['values', 'assets'], removeAssetIds: ['zzzz'] }, NOW);
  assert.ok(done.ok, done.ok ? '' : done.error);
  const plan = readPlan(s);
  const acoes = plan.classes.find((c) => c.name === 'Ações Brasil')!;
  const sector = acoes.dimensions.find((d) => d.name === 'Setor')!;
  assert.deepEqual(sector.values.map((v) => [v.name, v.targetPct]), [['Bancos', 50], ['Motores e Compressores', 30], ['Energia', 20], ['Seguros', null]]);
  const rf = plan.classes.find((c) => c.name === 'Renda Fixa')!;
  assert.deepEqual(rf.dimensions.find((d) => d.auto === 'indexer')!.values.map((v) => [v.name, v.targetPct]), [['Pós-fixado', 50], ['Inflação', 50]]);
  assert.deepEqual(rf.dimensions.find((d) => d.auto === 'issuer')!.values.map((v) => v.name), ['Bancos grandes', 'Bancos médios']);
  const asset = (code: string) => plan.assets!.find((a) => a.code === code)!;
  assert.deepEqual([asset('AAAA3').status, asset('AAAA3').weightPct, asset('CCCC3').status, asset('CCCC3').weightPct], ['recommended', 50, 'avoid', null]);
  assert.equal(asset('AAAA3').values[sector.id], sector.values[0]!.id);
  assert.equal(plan.assets!.some((a) => a.code === 'ZZZZ3'), false);
  assert.deepEqual(done.value.applied, { classes: 0, values: 9, assets: 7, removed: 1 });
  assert.deepEqual(s.getAllocationReport(id)!.appliedSections, ['classes', 'values', 'assets']);
  // A second pass has nothing left to do.
  const again = reviewSaved(s, id);
  assert.ok(again.ok);
  assert.equal([...again.value.review.classes, ...again.value.review.assets].every((x) => x.change === 'same'), true);
});

test('apply refuses what it should and leaves the plan alone', async () => {
  const s = store();
  assert.ok(savePlan(s, PLAN, NOW).ok);
  const id = await upload(s);
  const before = s.getSetting('allocation_plan');
  const code = (r: ReturnType<typeof applyReport>) => (r.ok ? 200 : r.status);
  assert.equal(code(applyReport(s, 'nope', { sections: ['classes'] }, NOW)), 404);
  assert.equal(code(applyReport(s, id, { sections: [] }, NOW)), 400);
  assert.equal(code(applyReport(s, id, { sections: ['other'] }, NOW)), 400);
  assert.equal(code(applyReport(s, id, null, NOW)), 400);
  assert.equal(code(applyReport(s, id, { sections: ['classes'], removeAssetIds: ['aaaa'] }, NOW)), 400, 'removing needs the assets section');
  assert.equal(code(applyReport(s, id, { sections: ['assets'], removeAssetIds: ['aaaa'] }, NOW)), 400, 'aaaa is in the report, it is not left out');
  assert.equal(s.getSetting('allocation_plan'), before);
  assert.deepEqual(s.getAllocationReport(id)!.appliedSections, []);
});

test('the routes list, review, apply and delete a saved report', async () => {
  const s = store();
  const id = await upload(s);
  const call = (method: string, path: string, body?: unknown) => apiRoute(method, path, new URLSearchParams(), s, NOW, body === undefined ? '' : JSON.stringify(body));
  const list = call('GET', '/api/allocation/reports');
  assert.equal(list?.status, 200);
  assert.deepEqual((list!.body as { reports: Array<{ id: string; classes: number; assets: number }> }).reports.map((r) => [r.id, r.classes, r.assets]), [[id, 4, 7]]);
  assert.equal(call('GET', `/api/allocation/reports/${id}`)?.status, 200);
  assert.equal(call('POST', `/api/allocation/reports/${id}/apply`, { sections: ['classes'] })?.status, 200);
  assert.equal(call('GET', '/api/allocation/reports/nope')?.status, 404);
  assert.equal(call('DELETE', `/api/allocation/reports/${id}`)?.status, 200);
  assert.equal(call('DELETE', `/api/allocation/reports/${id}`)?.status, 404);
  assert.equal(call('PUT', '/api/allocation/reports')?.status, 405);
});

test('two reports are compared by class and by asset, and the timeline lists the class figures of each', async () => {
  const s = store();
  const first = await upload(s);
  const changed = REPORT_LINES.map((l) => l.replace('R$ 100.000,00 50,0% 53,3% Continuar aportando', 'R$ 90.000,00 45,0% 53,3% Continuar aportando')).filter((l) => !l.startsWith('HHHH11')).map((l) => l.replace('GGGG11 Papel R$ 15.000,00 37,5% Fora da carteira Parar de aportar', 'GGGG11 Papel R$ 15.000,00 37,5% Lista aprovada Continuar aportando'));
  const page = new Page();
  changed.forEach((line, index) => page.put(40, 800 - index * 12, line));
  const later = await readReportFile(s, pdfOf([page]), new Date('2026-12-17T10:00:00Z'));
  assert.ok(later.ok);
  const result = compareReports(s, first, later.value.id);
  assert.ok(result.ok);
  const rf = result.value.classes.find((c) => c.name === 'Renda Fixa')!;
  assert.deepEqual([rf.from?.pct, rf.to?.pct, rf.to?.targetPct], [50, 45, 53.3]);
  const byCode = new Map(result.value.assets.map((a) => [a.code, a]));
  assert.deepEqual(byCode.get('HHHH11')?.change, 'removed');
  assert.deepEqual([byCode.get('GGGG11')?.change, byCode.get('GGGG11')?.from?.status, byCode.get('GGGG11')?.to?.status], ['status', 'avoid', 'approved']);
  assert.equal(result.value.unchangedAssets + result.value.assets.length >= 7, true);
  assert.equal(compareReports(s, first, first).ok, false);
  assert.equal(compareReports(s, first, 'nope').ok, false);
  const timeline = reportTimeline(s);
  assert.equal(timeline.length, 2);
  assert.deepEqual(timeline.map((p) => p.classes.find((c) => c.name === 'Renda Fixa')!.pct).sort(), [45, 50]);
  const call = apiRoute('GET', '/api/allocation/reports/compare', new URLSearchParams({ from: first, to: later.value.id }), s, NOW, '');
  assert.equal(call?.status, 200);
  assert.equal(apiRoute('GET', '/api/allocation/reports/timeline', new URLSearchParams(), s, NOW, '')?.status, 200);
});

test('a report over the size limit is refused before it is read', async () => {
  const big = await readReportFile(store(), new Uint8Array(MAX_REPORT_BYTES + 1), NOW);
  assert.deepEqual(big.ok ? null : [big.status, big.error, big.message], [413, 'payload_too_large', 'O arquivo passa de 20 MB.']);
});

test('weights that add to a hair over 100 because of the report rounding are trimmed on apply, and the owner is told', async () => {
  const s = store();
  const lines = REPORT_LINES.map((l) => l.replace('R$ 30.000,00 50,0% 50,0% Carteira', 'R$ 30.000,00 50,0% 50,2% Carteira'));
  const page = new Page();
  lines.forEach((line, index) => page.put(40, 800 - index * 12, line));
  const read = await readReportFile(s, pdfOf([page]), NOW);
  assert.ok(read.ok);
  const done = applyReport(s, read.value.id, { sections: ['classes', 'values', 'assets'] }, NOW);
  assert.ok(done.ok, done.ok ? '' : done.error);
  assert.deepEqual(readPlan(s).assets!.find((a) => a.code === 'AAAA3')!.weightPct, 50);
  assert.equal(done.value.adjustments.length, 1);
  assert.match(done.value.adjustments[0]!, /Ações Brasil.*AAAA3 baixou 0,2 ponto/);
  // A real excess is still refused.
  const wide = lines.map((l) => l.replace('R$ 30.000,00 50,0% 50,2% Carteira', 'R$ 30.000,00 50,0% 55,0% Carteira'));
  const page2 = new Page();
  wide.forEach((line, index) => page2.put(40, 800 - index * 12, line));
  const bad = await readReportFile(store(), pdfOf([page2]), NOW);
  assert.ok(bad.ok);
  const s2 = store();
  const read2 = await readReportFile(s2, pdfOf([page2]), NOW);
  assert.ok(read2.ok);
  assert.equal(applyReport(s2, read2.value.id, { sections: ['assets'] }, NOW).ok, false);
});

test('the owner can correct what was read: class targets, assets and indexer targets, and the review follows', async () => {
  const s = store();
  const id = await upload(s);
  const review = reviewSaved(s, id);
  assert.ok(review.ok);
  assert.equal(review.value.review.edited, false);
  const edited = editReport(s, id, {
    classes: [{ name: 'Renda Fixa', targetPct: 35, capPct: null, minWealth: null }, { name: 'Ações Brasil', targetPct: 25, capPct: 30, minWealth: 1000000 }],
    assets: [{ className: 'Ações Brasil', code: 'aaaa3', segment: 'Bancos', status: 'recommended', weightPct: 60 }, { className: 'Ações Brasil', code: 'NEWW3', segment: 'Energia', status: 'recommended', weightPct: 40 }],
    slices: [{ kind: 'indexer', name: 'Pós-fixado', targetPct: 70 }],
  });
  assert.ok(edited.ok, edited.ok ? '' : edited.error);
  const r = edited.value.review;
  assert.equal(r.edited, true);
  assert.deepEqual(r.classes.slice(0, 2).map((c) => [c.name, c.proposed.targetPct, c.proposed.capPct, c.proposed.minWealth]), [['Renda Fixa', 35, null, null], ['Ações Brasil', 25, 30, 1000000]]);
  assert.deepEqual(r.assets.map((a) => [a.code, a.weightPct]), [['AAAA3', 60], ['NEWW3', 40]]);
  assert.equal(r.values.find((v) => v.kind === 'indexer' && v.name === 'Pós-fixado')!.proposed, 70);
  // Saved: opening it again gives the corrected figures.
  const again = reviewSaved(s, id);
  assert.ok(again.ok);
  assert.equal(again.value.review.assets.length, 2);
  const bad = (body: unknown) => editReport(s, id, body).ok;
  assert.equal(bad({ classes: [{ name: 'Outra', targetPct: 10 }] }), false);
  assert.equal(bad({ assets: [{ className: 'Ações Brasil', code: 'x y', status: 'recommended', weightPct: 1 }] }), false);
  assert.equal(bad({ assets: [{ className: 'Ações Brasil', code: 'AAAA3', status: 'recommended', weightPct: 101 }] }), false);
  assert.equal(bad({ assets: [{ className: 'Ações Brasil', code: 'AAAA3', status: 'recommended', weightPct: 1 }, { className: 'Ações Brasil', code: 'aaaa3', status: 'avoid', weightPct: null }] }), false);
  assert.equal(editReport(s, 'nope', {}).ok, false);
});
