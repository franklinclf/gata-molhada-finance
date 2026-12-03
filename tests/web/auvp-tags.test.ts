import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planLine, resultLine, skippedLine } from '../../web/src/auvp-tags.ts';

const NOW = new Date('2026-10-27T15:00:00Z');
const skipped = { not_in_app: 0, excluded: 0, role: 0, no_category: 0, owner_tag: 0, already: 0 };
const plan = (extra = {}) => ({ window: { from: '2026-07-29', to: '2027-11-30' }, perTag: [], toCreate: [], tag: 0, retag: 0, skipped, sample: [], ...extra });
const run = (extra = {}) => ({ at: '2026-10-27T14:45:00Z', trigger: 'manual' as const, created: [], tagged: 0, retagged: 0, failed: [], failedCount: 0, left: 0, leftReason: null, error: null, ...extra });

test('the skipped line names only what is left out, in the singular or the plural', () => {
  assert.equal(skippedLine(skipped), null);
  assert.equal(skippedLine({ ...skipped, owner_tag: 1, no_category: 3 }), 'Ficam de fora: 1 já tem tag sua; 3 sem categoria.');
});

test('the plan line says how many records change and which tags are new', () => {
  assert.match(planLine(plan()), /^Nada a aplicar/);
  assert.equal(planLine(plan({ tag: 2, retag: 1, toCreate: ['Mercado'] })), '3 transações recebem uma tag: 2 sem tag e 1 troca de uma tag que o app mesmo pôs. 1 tag nova será criada (Mercado).');
});

test('the result line says what was done, what failed and what waits', () => {
  assert.equal(resultLine(run({ tagged: 1 }), NOW), 'Última vez (manual), há 15 min: 1 transação marcada.');
  assert.equal(resultLine(run({ trigger: 'auto', tagged: 3, retagged: 2, failedCount: 1, left: 4, leftReason: 'rate_limit' }), NOW), 'Última vez (automática), há 15 min: 3 transações marcadas, 2 trocas, 1 com erro, 4 ficam para a próxima vez (o AUVP pediu para esperar).');
  assert.equal(resultLine(run({ error: 'não foi possível ler o AUVP (HTTP 500)' }), NOW), 'Última vez (manual), há 15 min: não foi possível ler o AUVP (HTTP 500).');
});
