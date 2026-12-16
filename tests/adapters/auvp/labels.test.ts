import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelFor, parseAuvpLabels, siblingLabel, withoutLegalWords } from '../../../src/adapters/auvp/labels.ts';

const ITEM = '0a0a0a0a-0000-4000-8000-00000000000a';
const OTHER = '0b0b0b0b-0000-4000-8000-00000000000b';
const hint = (extra: Partial<Parameters<typeof labelFor>[0]> = {}) => ({ itemId: ITEM, connectorId: null, connectorName: null, bankCodes: [], names: [], ...extra });

test('AUVP_LABELS reads itemId:Label pairs, with spaces, accents and colons inside the label', () => {
  assert.deepEqual(parseAuvpLabels(` ${ITEM}:Itaú , ${OTHER}:Banco: Exemplo`), { [ITEM]: 'Itaú', [OTHER]: 'Banco: Exemplo' });
});

test('AUVP_LABELS rejects malformed and duplicate entries', () => {
  assert.throws(() => parseAuvpLabels(ITEM), /expected itemId:Label/);
  assert.throws(() => parseAuvpLabels(`:Itaú`), /expected itemId:Label/);
  assert.throws(() => parseAuvpLabels(`${ITEM}:`), /expected itemId:Label/);
  assert.throws(() => parseAuvpLabels(`${ITEM}:A,${ITEM}:B`), /duplicate item id/);
  assert.throws(() => parseAuvpLabels(' , '), /no labels/);
});

test('the explicit label wins over every guess', () => {
  assert.deepEqual(labelFor(hint({ bankCodes: ['341'], names: ['nubank'] }), { [ITEM]: 'Meu Itaú' }), { label: 'Meu Itaú', origin: 'configured' });
});

test('without an entry the label is guessed from the connector name, then the bank code, then the account names', () => {
  assert.deepEqual(labelFor(hint({ connectorName: 'Itaú Unibanco', bankCodes: ['260'] }), {}), { label: 'Itaú', origin: 'connector' });
  assert.deepEqual(labelFor(hint({ connectorName: 'Banco Exemplo', bankCodes: ['260'] }), {}), { label: 'Banco Exemplo', origin: 'connector' });
  assert.deepEqual(labelFor(hint({ bankCodes: ['0341'.slice(1)], names: ['nubank'] }), {}), { label: 'Itaú', origin: 'bank_code' });
  assert.deepEqual(labelFor(hint({ bankCodes: ['999'], names: ['Cartao Gold', 'Nubank Roxinho'] }), {}), { label: 'Nubank', origin: 'name' });
  assert.deepEqual(labelFor(hint({ names: ['gold'] }), {}), { label: 'AUVP 0a0a0a0a', origin: 'unknown' });
});

test('a payment institution is named after itself, so its name without the legal words is the label, and a card name never is', () => {
  assert.deepEqual(labelFor(hint({ bankCodes: ['999'], names: ['XPTO PAY INSTITUICAO DE PAGAMENTO S.A.'], bankNames: ['XPTO PAY INSTITUICAO DE PAGAMENTO S.A.'] }), {}), { label: 'XPTO PAY', origin: 'name' });
  assert.deepEqual(labelFor(hint({ names: ['gold'], bankNames: [] }), {}), { label: 'AUVP 0a0a0a0a', origin: 'unknown' });
  assert.equal(withoutLegalWords('Banco S.A.'), null);
  assert.equal(withoutLegalWords('Conta Corrente'), null);
  assert.equal(withoutLegalWords('Zeta Bank Ltda'), 'Zeta Bank');
});

test('an item with only cards takes the label of the item whose connector number is the icon number of its connector', () => {
  const bank = hint({ itemId: ITEM, connectorId: '603', iconId: '203', bankCodes: ['237'] });
  const cardsOnly = hint({ itemId: OTHER, connectorId: '775', iconId: '603', names: ['CARTAO ALFA PLATINUM'] });
  const stranger = hint({ itemId: '0c0c0c0c-0000-4000-8000-00000000000c', connectorId: '888', iconId: '888', names: ['outro'] });
  const identified = [{ hint: bank, label: 'Bradesco' }];
  assert.equal(siblingLabel(cardsOnly, identified), 'Bradesco');
  assert.equal(siblingLabel(stranger, identified), null);
  // The same connector or the same icon also count, and an item is never its own sibling.
  assert.equal(siblingLabel({ ...stranger, connectorId: '603' }, identified), 'Bradesco');
  assert.equal(siblingLabel({ ...stranger, iconId: '203' }, identified), 'Bradesco');
  assert.equal(siblingLabel(bank, identified), null);
});
