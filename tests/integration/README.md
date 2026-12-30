# Integration Test Plan (Real PostgreSQL 17)

Each test maps directly to the acceptance criteria in `docs/COMPLETE-DEVELOPER-SPEC.md` Section 8:

1. `dress-identity.test.ts` — Two identical dresses (`RL-R01`, `RL-R02`) maintain independent acquisition costs, payment allocations, rentals, and care logs.
2. `dress-financial-example.test.ts` — Worked example reconciles to the exact paisa (cost ₹12,000, paid ₹9,000, supplier due ₹3,000, fees ₹15,000, receipts ₹13,000, customer due ₹2,000, care ₹1,500, basis ₹13,500, remaining ₹500; advance ₹1,000 & deposit ₹2,000 excluded).
3. `unallocated-purchase-and-unknown-cost.test.ts` — Partial invoice-level payment never fabricates per-piece paid amounts; unknown cost suppresses recovery (`null`).
4. `expense-allocation.test.ts` — Single cleaning bill split across 3 dresses counts once globally and sums to parent expense.
5. `rental-usage-counts.test.ts` — 3 actual handovers + 2 future bookings = 3 times rented, 2 upcoming; retries/reprints/extensions/refunds never increment.
6. `concurrency-and-idempotency.test.ts` — Parallel overlapping rental reservations (exactly 1 succeeds); parallel last-unit sales (exactly 1 succeeds, stock never negative); repeated `Idempotency-Key` returns same result; mismatched payload fails.
7. `historical-rates-and-date-bases.test.ts` — Price edits never alter saved bookings/invoices; period counts use actual pickup date, not return date.
8. `notifications-lifecycle.test.ts` — Outbox -> scheduled job -> active notification with no browser open; retries deduplicate; reschedule/cancel supersedes stale jobs; read/snooze does not resolve overdue; return resolves return alert while balance/deposit task stays open; restart catch-up collapses obsolete reminders; worker health recorded.
9. `authorization-and-leak-prevention.test.ts` — Counter and tailor cannot fetch owner-only acquisition cost, supplier due, recovery fields, or unauthorized notification links directly via API or CSV export.
10. `custom-orders-and-measurements.test.ts` — Advance applied once at delivery; later customer measurement updates do not mutate earlier order snapshot; material issue deducted once.
11. `returns-and-deposits.test.ts` — Retail return prevents double refund/restock; rental deposit deduction links to damage charge without duplicating cash receipt.
12. `backup-restore-check.md` — Procedure for `pg_dump` + private `storage/` archive restore into isolated DB.
