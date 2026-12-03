import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelFor, parseAuvpLabels } from '../../../src/adapters/auvp/labels.ts';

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
