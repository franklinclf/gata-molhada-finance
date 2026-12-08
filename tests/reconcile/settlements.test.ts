import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withoutRolledUpSettlements } from '../../src/reconcile/settlements.ts';
import type { SourceView } from '../../src/reconcile/types.ts';
import type { SourceTransaction } from '../../src/core/types.ts';

const tx = (externalId: string, day: string, amount: number, description: string): SourceTransaction => ({
  externalId, accountExternalId: 'a', occurredAt: `${day}T15:00:00Z`, amount, description, descriptionRaw: null, status: 'posted', installment: null, category: null,
});
const view = (sourceId: string, transactions: SourceTransaction[]): SourceView => ({ sourceId, priority: sourceId === 'pluggy' ? 1 : 2, accounts: [], transactions, freshness: [] });

test('a settlement written as one net line in one source and as gross plus fees in another counts once', () => {
  const auvp = view('auvp', [tx('n1', '2026-12-07', -62177, 'LIQ BOLSA (Operacoes)- Pregão:03/12/2026'), tx('n2', '2026-12-07', -33956, 'LIQ BOLSA (Operacoes)- Pregão:04/12/2026'), tx('other', '2026-12-07', -5000, 'Padaria')]);
  const pluggy = view('pluggy', [
    tx('g1', '2026-12-07', -62160, 'LIQ BOLSA - VISTA BRUTO - PREGÃO: 03/12/2026 - EXEC.: 85'),
    tx('f1', '2026-12-07', -13, 'LIQ BOLSA - VISTA TX CCP B3 - PREGÃO: 03/12/2026 - EXEC.: 85'),
    tx('f2', '2026-12-07', -3, 'LIQ BOLSA - VISTA TX EMOL B3 - PREGÃO: 03/12/2026 - EXEC.: 85'),
    tx('f3', '2026-12-07', -1, 'LIQ BOLSA - VISTA TX TTA B3 - PREGÃO: 03/12/2026 - EXEC.: 85'),
    // The 04/12 pieces on this day do not add up to the net line (part of that settlement came on another day), so that line stays.
    tx('g2', '2026-12-07', -30000, 'LIQ BOLSA - VISTA BRUTO - PREGÃO: 04/12/2026 - EXEC.: 85'),
  ]);
  const [a, p] = withoutRolledUpSettlements([auvp, pluggy]);
  assert.deepEqual(a!.transactions.map((t) => t.externalId), ['n2', 'other']);
  assert.equal(p!.transactions.length, 5, 'the pieces are all kept');
  // Nothing to join: the views come back untouched.
  const alone = [view('auvp', auvp.transactions)];
  assert.equal(withoutRolledUpSettlements(alone), alone);
});

test('a card payment the retired source saved twice, with a time and as a date only, counts once', async () => {
  const { withoutDateOnlyTwins } = await import('../../src/reconcile/settlements.ts');
  const timed = { ...tx('t', '2026-08-14', 222201, 'Pagamento recebido'), occurredAt: '2026-08-14T17:28:56.097Z' };
  const dateOnly = { ...tx('d', '2026-08-14', 222201, 'Pagamento recebido'), occurredAt: '2026-08-14T03:00:00.000Z' };
  const other = { ...tx('o', '2026-08-14', 5000, 'Padaria'), occurredAt: '2026-08-14T03:00:00.000Z' };
  const alone = { ...tx('a', '2026-09-14', 100, 'Pagamento recebido'), occurredAt: '2026-09-14T03:00:00.000Z' };
  const [pierre, pluggy] = withoutDateOnlyTwins([view('pierre', [timed, dateOnly, other, alone]), view('pluggy', [dateOnly])]);
  assert.deepEqual(pierre!.transactions.map((t) => t.externalId), ['t', 'o', 'a']);
  assert.equal(pluggy!.transactions.length, 1, 'other sources are left as they are');
});
