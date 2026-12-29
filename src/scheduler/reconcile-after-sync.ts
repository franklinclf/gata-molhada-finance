import type { Store } from '../store/store.ts';
import { runReconciliation } from '../reconcile/run.ts';
import { settleManualProceeds } from '../api/manual-proceeds.ts';
import { realProceeds } from '../api/proceeds.ts';

/** What the observer runs after reading new data: rebuild accounts, transactions and findings, then drop the proventos typed by hand that a real payout now covers. */
export function reconcileAfterSync(store: Store): void {
  runReconciliation(store);
  settleManualProceeds(store, realProceeds(store), new Date());
}
