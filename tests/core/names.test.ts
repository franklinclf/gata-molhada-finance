import { test } from 'node:test';
import assert from 'node:assert/strict';
import { institutionKey } from '../../src/core/names.ts';


test('the issuer of a card and its bank, and the long and short names of a broker, are one institution', () => {
  assert.equal(institutionKey('Bradescard'), institutionKey('Bradesco'));
  assert.equal(institutionKey('BTGPactual'), institutionKey('BTG'));
  assert.notEqual(institutionKey('Itaú'), institutionKey('Nubank'));
});
