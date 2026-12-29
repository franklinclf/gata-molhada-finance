import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerConfirm, askConfirm, cancelConfirms, pendingConfirm } from '../../web/src/confirm.ts';
import { currentUndo, dismissUndo, offerUndo } from '../../web/src/undo.ts';

test('questions are answered in order, and a second press on one does not answer the next', async () => {
  const first = askConfirm({ message: 'Excluir a meta “Viagem”?', action: 'Excluir', danger: true });
  const second = askConfirm({ message: 'Remover a regra “Mercado”?', action: 'Remover' });
  const id = pendingConfirm()!.id;
  answerConfirm(id, true);
  answerConfirm(id, true);
  assert.equal(await first, true);
  assert.equal(pendingConfirm()!.action, 'Remover');
  answerConfirm(pendingConfirm()!.id, false);
  assert.equal(await second, false);
  assert.equal(pendingConfirm(), null);
});

test('leaving answers no to everything that is waiting', async () => {
  const waiting = [askConfirm({ message: 'a', action: 'Excluir' }), askConfirm({ message: 'b', action: 'Excluir' })];
  cancelConfirms();
  assert.deepEqual(await Promise.all(waiting), [false, false]);
});

test('the newest undo replaces the one before, and closing an old one keeps the new one', () => {
  offerUndo({ message: 'primeiro', undo: () => {} });
  const old = currentUndo()!.id;
  offerUndo({ message: 'segundo', undo: () => {} });
  dismissUndo(old);
  assert.equal(currentUndo()!.message, 'segundo');
  dismissUndo();
  assert.equal(currentUndo(), null);
});
