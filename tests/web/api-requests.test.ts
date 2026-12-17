import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The server refuses a POST or PUT that is not declared as JSON (415), so a call with no body still has to say so.
test('every POST and PUT of the web client declares a JSON body', () => {
  const source = readFileSync(fileURLToPath(new URL('../../web/src/api.ts', import.meta.url)), 'utf8');
  const writes = source.split('\n').filter((line) => /method:[^,}]*'(?:POST|PUT)'/.test(line));
  assert.ok(writes.length > 20, `found ${writes.length} write calls`);
  assert.deepEqual(writes.filter((line) => !/Content-Type/.test(line)), []);
});
