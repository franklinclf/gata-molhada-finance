import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiResultText, firstFilled, groupTotals, usd } from '../../web/src/pages/settings-logic.ts';

test('usd writes dollars the pt-BR way, keeping the third digit of a small cost', () => {
  assert.match(usd(2), /^US\$\s2,00$/);
  assert.match(usd(0.115), /^US\$\s0,115$/);
});

test('a group total keeps spending and net income apart', () => {
  assert.deepEqual(groupTotals([{ amount: 1000 }, { amount: -400 }, { amount: 250 }, { amount: 0 }]), { spent: 1250, earned: 400 });
  assert.deepEqual(groupTotals([]), { spent: 0, earned: 0 });
});

test('a list opens on the first tab that has something', () => {
  const order = ['applied', 'accepted', 'rejected'] as const;
  assert.equal(firstFilled({ applied: 0, accepted: 3, rejected: 1 }, order, 'applied'), 'accepted');
  assert.equal(firstFilled({ applied: 2, accepted: 3, rejected: 1 }, order, 'applied'), 'applied');
  assert.equal(firstFilled({ applied: 0, accepted: 0, rejected: 0 }, order, 'applied'), 'applied');
});

test('the AI job result is read in Portuguese', () => {
  assert.equal(aiResultText(null), null);
  assert.equal(aiResultText('nothing new to categorize'), 'nada novo para categorizar');
  assert.equal(aiResultText('off'), 'desligada');
  assert.match(aiResultText('asked 4, applied 3, suggested 1, dropped 0, cost US$ 0.0123')!, /^4 perguntadas, 3 aplicadas, 1 sugeridas, 0 descartadas, custo US\$\s0,012$/);
  assert.match(aiResultText('asked 4, applied 3, suggested 1, dropped 0, cost US$ 0.5000, stopped by budget')!, /\(parou: orçamento do mês\)$/);
  assert.equal(aiResultText('something else'), 'something else');
});
