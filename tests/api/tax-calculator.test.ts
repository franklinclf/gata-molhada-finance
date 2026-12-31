import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { annualTax, carneLeao, lateness, readTaxInputs, saveTaxInputs, taxCalendar, type TaxInputs } from '../../src/api/tax-calculator.ts';
import { taxYear } from '../../src/core/tax-rules.ts';
import { openSqliteStore } from '../../src/store/sqlite-store.ts';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url));
const NOW = new Date('2026-12-07T15:00:00Z');
const RULES = taxYear(2026);
const inputs = (over: Partial<TaxInputs> = {}): TaxInputs => ({ taxableIncome: 0, withheld: 0, socialSecurity: 0, dependents: 0, health: 0, education: [], pension: 0, alimony: 0, paid: 0, monthlyRental: {}, ...over });

test('inputs are kept by year and bad ones are refused', () => {
  const store = openSqliteStore(':memory:', MIGRATIONS);
  assert.deepEqual(readTaxInputs(store, 2026), inputs());
  assert.equal(saveTaxInputs(store, 2026, { taxableIncome: 7000000, dependents: 1, education: [100000], monthlyRental: { '2026-03': 200000 } }, NOW).ok, true);
  assert.equal(saveTaxInputs(store, 2025, { health: 5000 }, NOW).ok, true);
  assert.equal(readTaxInputs(store, 2026).taxableIncome, 7000000);
  assert.deepEqual(readTaxInputs(store, 2026).monthlyRental, { '2026-03': 200000 });
  for (const bad of [{ taxableIncome: -1 }, { health: 1.5 }, { paid: '10' }, { dependents: 30 }, { education: [-1] }, { monthlyRental: { '2025-01': 100 } }, { monthlyRental: [] }]) {
    const result = saveTaxInputs(store, 2026, bad, NOW);
    assert.equal(result.ok, false, JSON.stringify(bad));
  }
  assert.equal(readTaxInputs(store, 2026).taxableIncome, 7000000);
});

test('the annual reduction clears the tax at 60.000 and fades out at 88.200', () => {
  const at = (taxableIncome: number) => annualTax(inputs({ taxableIncome }), RULES).simplified;
  assert.equal(at(6000000).due, 0);
  // The formula starts a little above the cap of the full band, so nothing jumps just past 60.000.
  assert.equal(at(6000001).due, 0);
  const full = annualTax(inputs({ taxableIncome: 6000000 }), RULES).complete;
  assert.equal(full.reduction, RULES.annualReduction.fullMax);
  assert.ok(Math.abs(annualTax(inputs({ taxableIncome: 6000001 }), RULES).complete.reduction - full.reduction) < 200);
  assert.equal(at(8820000).reduction, 2);
  assert.equal(at(8820001).reduction, 0);
});

test('complete deductions are capped and the cheaper model wins', () => {
  const result = annualTax(inputs({ taxableIncome: 10000000, dependents: 1, education: [500000, 100000], pension: 2000000, health: 3000000, withheld: 500000, paid: 100000 }), RULES);
  assert.equal(result.complete.deductions, 227508 + 3000000 + 356150 + 100000 + 1200000);
  assert.equal(result.simplified.deductions, 1764000);
  assert.equal(result.best, 'complete');
  assert.equal(result.complete.balance, result.complete.due - 600000);
  assert.equal(result.missing, false);
  assert.equal(annualTax(inputs(), RULES).missing, true);
  assert.ok(annualTax(inputs({ withheld: 1000 }), RULES).simplified.balance < 0);
});

test('income from individuals counts in the year', () => {
  const result = annualTax(inputs({ taxableIncome: 5000000, monthlyRental: { '2026-01': 1000000 } }), RULES);
  assert.equal(result.simplified.rows[0]!.value, 6000000);
});

test('carnê-leão is due on the last business day of the following month', () => {
  const months = carneLeao(inputs({ monthlyRental: { '2026-11': 1000000, '2026-01': 200000, '2026-02': 0, '2026-12': 300000 } }), RULES);
  assert.deepEqual(months.map((m) => [m.month, m.dueDay, m.code]), [['2026-01', '2026-02-27', '0190'], ['2026-11', '2026-12-30', '0190'], ['2026-12', '2027-01-29', '0190']]);
  assert.equal(months[0]!.tax, 0);
  assert.equal(months[1]!.tax, 167429);
});

test('a late payment has a capped fine and 1% only after the month of the due day', () => {
  assert.deepEqual([lateness(100000, '2026-03-31', '2026-03-31', taxYear(2026)).total, lateness(100000, '2026-03-10', '2026-03-20', taxYear(2026)).interest1], [100000, 0]);
  const late = lateness(100000, '2026-03-31', '2026-04-10', taxYear(2026));
  assert.deepEqual([late.fine, late.interest1, late.total], [3300, 1000, 104300]);
  assert.match(late.note, /Selic/);
  assert.equal(lateness(100000, '2026-01-30', '2026-12-30', taxYear(2026)).fine, 20000);
});

test('the calendar is ordered and marks the declaration as not published', () => {
  const dates = taxCalendar(2026);
  assert.deepEqual(dates.map((d) => d.day), ['2026-02-27', '2026-05-29', '2026-11-30', '2027-02-26', '2027-02-28', '2027-05-31']);
  assert.match(dates.at(-1)!.detail, /não publicado/);
});
