import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, addMonths, allowedDay, clampDayTo, dayLimits, monthCells } from '../../web/src/date-field.ts';

test('a date field never goes before 2026-01-01', () => {
  assert.deepEqual(dayLimits(), { min: '2026-01-01', max: undefined });
  assert.deepEqual(dayLimits('2025-03-01', '2026-12-31'), { min: '2026-01-01', max: '2026-12-31' });
  assert.equal(dayLimits('2026-05-10').min, '2026-05-10');
});

test('days outside the limits are refused and pulled inside', () => {
  const limits = dayLimits('2026-02-10', '2026-02-20');
  assert.equal(allowedDay('2026-02-10', limits), true);
  assert.equal(allowedDay('2026-02-21', limits), false);
  assert.equal(clampDayTo('2026-01-05', limits), '2026-02-10');
  assert.equal(clampDayTo('2026-03-01', limits), '2026-02-20');
});

test('a month starts on its weekday, with Sunday first', () => {
  const cells = monthCells('2026-10'); // 1 October 2026 is a Thursday
  assert.deepEqual(cells.slice(0, 5), [null, null, null, null, '2026-10-01']);
  assert.equal(cells.at(-1), '2026-10-31');
});

test('moving by days and months crosses the edges', () => {
  assert.equal(addDays('2026-01-31', 1), '2026-02-01');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-12-15', 1), '2027-01-15');
  assert.equal(addMonths('2027-01-15', -1), '2026-12-15');
});
