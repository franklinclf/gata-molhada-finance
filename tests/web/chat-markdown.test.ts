import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBlocks, parseInline } from '../../web/src/pages/chat-markdown.ts';

test('inline: bold and code are split from plain text', () => {
  assert.deepEqual(parseInline('a **b** c `d`'), [
    { kind: 'text', text: 'a ' },
    { kind: 'bold', text: 'b' },
    { kind: 'text', text: ' c ' },
    { kind: 'code', text: 'd' },
  ]);
});

test('inline: markup characters that do not pair stay as text', () => {
  assert.deepEqual(parseInline('2 ** 3 e `x'), [{ kind: 'text', text: '2 ** 3 e `x' }]);
});

test('numbered points separated by blank lines form one list and keep their numbers', () => {
  const blocks = parseBlocks('Pistas:\n\n1) Primeira\ncontinua\n\n2) Segunda\n\nFim.');
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0]?.kind, 'paragraph');
  const list = blocks[1];
  assert.ok(list?.kind === 'list' && list.ordered);
  assert.deepEqual(list.items.map((i) => i.number), [1, 2]);
  assert.equal(list.items[0]?.lines.length, 2);
  assert.equal(blocks[2]?.kind, 'paragraph');
});

test('bullets and html-looking text are plain data', () => {
  const blocks = parseBlocks('- um\n- <b>dois</b>');
  assert.ok(blocks[0]?.kind === 'list' && !blocks[0].ordered);
  assert.deepEqual(blocks[0].items[1]?.lines[0], [{ kind: 'text', text: '<b>dois</b>' }]);
});

test('an empty answer has no blocks', () => {
  assert.deepEqual(parseBlocks(' \n\n'), []);
});
