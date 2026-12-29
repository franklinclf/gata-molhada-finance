import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PALETTES } from '../../web/src/theme.ts';

test('the :root fallbacks of styles.css are the default palette, so nothing changes color when the theme is applied', () => {
  const css = readFileSync(new URL('../../web/src/styles.css', import.meta.url), 'utf8');
  const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
  for (const [name, value] of Object.entries(PALETTES[0]!.vars)) {
    const found = new RegExp(`${name}:\\s*([^;]+);`).exec(root)?.[1];
    assert.equal(found, value, name);
  }
});
