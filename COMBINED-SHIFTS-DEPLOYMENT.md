# Combined cashier shifts

The third selection records a **single** reconciliation for both shifts when the same cashier remains on duty and the first shift was not already recorded separately. Enter cumulative gross sales, Master, worker invoices and cashier opening for both shifts once; never enter cash already posted again. The existing net calculation is unchanged. Historical amounts are not rewritten.

Deployment order:
1. Verify that this is the actual Hill Financial Supabase project containing `public.haail_state`, not HILL STAFF PRO. Review the active cashier save RPCs and take a pre-deployment snapshot. Validate `cashier-shift-guard.sql` in an isolated database using representative synthetic fixtures, including old-client writes and the daily reconcile trigger.
2. Apply the reviewed migration to the actual Finance database; verify trigger status and the authenticated readiness RPC. No existing entries are updated by the migration. Verify both manager and cashier paths in synthetic/staging tests, including first+second independently and combined conflicts in both directions, different cashier/date, corrections and cancellations.
3. Only after verification merge this branch to the live branch. The combined client selection is fail-closed if the readiness RPC is unavailable. Verify published Pages build. Do not run on the Staff payroll project.

The draft client passed isolated JavaScript tests with mocked API; the production database and SQL migration remain unverified and must not be assumed deployed.
