import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brlCompact, numCompact } from '../../web/src/format.ts';
import { productName } from '../../web/src/names.ts';

const plain = (text: string) => text.replace(/\s/g, ' ');

test('brlCompact writes whole reais under a thousand and keeps one decimal only in "mil"', () => {
  assert.equal(plain(brlCompact(43_780)), 'R$ 438');
  assert.equal(plain(brlCompact(50_032)), 'R$ 500');
  assert.equal(plain(brlCompact(92_080)), 'R$ 921');
  assert.equal(plain(brlCompact(190_000)), 'R$ 1,9 mil');
  assert.equal(plain(brlCompact(-43_780)), '\u2212R$ 438');
});

test('numCompact is the same figure without the currency', () => {
  assert.equal(plain(numCompact(370_000)), '3,7 mil');
  assert.equal(plain(numCompact(43_780)), '438');
  assert.equal(numCompact(370_000, true), '••••');
});

test('a short name in capitals keeps up to three letters as an acronym', () => {
  assert.equal(productName('', 'BTG'), 'BTG');
  assert.equal(productName('Sul', 'CONTA PLUS'), 'Conta Plus');
});
