# Two-day implementation checklist

## Assumptions and finish line

One experienced developer, two focused eight-hour days, a familiar application framework, an accessible relational database/auth service and no existing data migration. These are timeboxes, not guaranteed estimates. The repository currently contains planning documents only.

The clarified scope adds required per-dress purchase/rental finances and in-app event/deadline notifications. The complete scope may exceed two days. Use [COMPLETE-DEVELOPER-SPEC.md](COMPLETE-DEVELOPER-SPEC.md) as the consolidated handoff; prioritize a working sample-data pilot and explicitly track unfinished requirements.

Finish line: a sample-data pilot that can add stock, sell, book/pick up/return a rental, create/deliver a tailoring order, print saved documents, reconcile dress costs/collections/dues and show real in-app due/overdue alerts. Real boutique use requires completed financial corrections, role enforcement, tax setup, printer checks, scheduler operation and recovery validation. If those do not fit, deliver the pilot with sample data and continue hardening.

## Day 1: foundation, stock and retail

| Hours | Work | Visible result |
|---|---|---|
| 0-1 | App setup, database migrations, auth, fixed roles, business settings | Owner login and working navigation |
| 1-2 | Customers, product/variant forms, protected photo upload | Add customer and zero-stock dress |
| 2-3.5 | Opening stock, rental piece/acquisition registration, movement/cost ledger | Retail 5 units and distinct costed rental piece |
| 3.5-5 | Money, deposits, immutable documents, idempotency and transactional event outbox | Shared receipt/print layout and durable source events |
| 5-7 | Retail draft/confirm, stock locking, payments, reprint, basic linked return | Sale leaves 4 units; retry creates no duplicate |
| 7-8 | Integration checks, fixture data, fix failures | Day-1 acceptance flow passes |

Day-1 gate: if stock or payment correctness fails, fix it before rentals. Defer dashboard polish and optional fields first.

## Day 2: rentals, custom orders and reconciliation

| Hours | Work | Visible result |
|---|---|---|
| 0-2.5 | Rental availability/reservation, advance/deposit, pickup, return, cleaning, cancellation and per-dress event log | Rental sample reconciles; dress history/count works |
| 2.5-4 | Custom design/measurements, stages, material issue, delivery and advance application | Delivered order with final invoice |
| 4-5 | Supplier purchase/payment allocation, direct dress costs and paid expenses | Per-piece acquisition/payable/cost sources reconcile |
| 5-6 | Dress finance/history table, cost recovery and owner review queues | Dashboard drills into exact dress records |
| 6-7 | Background reminder worker, in-app inbox, due/overdue checks, lifecycle invalidation | Alerts work with all browsers closed |
| 7-8 | Cross-flow/access/notification checks, corrections, recovery and print | Demonstrable pilot and explicit gap list |

At hour 4, if custom/rental settlement remains unfinished, reassess the timebox. Defer decorative charts, advanced exports, predictive recommendations and external messaging first. Keep dress financials and in-app deadline alerts as outstanding core requirements if not completed; do not silently defer them from the agreed scope. Never substitute static totals/browser timers for working balances/background scheduling.

## Task board in build order

- [ ] M01: Database and auth integration; fixed roles; business settings.
- [ ] M02: Customer search/add; history query.
- [ ] M03: Product/variant form; image storage; service flags.
- [ ] M04: Opening stock; materials; rental pieces; movement ledger.
- [ ] M05: Money calculations; charge/payment allocation; deposit ledger.
- [ ] M05: Numbering; immutable print snapshots; retry/idempotency.
- [ ] M06: Retail confirm and inspected return.
- [ ] M07: Atomic reservation conflict protection and date buffer.
- [ ] M07: Pickup, return, deposit settlement, cleaning and cancellation.
- [ ] M07/M11: Per-piece dress history, lifetime/period rental count, current state, next booking and dashboard drill-down; see DRESS-TRACKING.md.
- [ ] M08: Order measurements/design; tailor stage history.
- [ ] M08: Material issue; final balance/delivery; cancellation.
- [ ] M09: Supplier purchases, stock receipt and payment/balance.
- [ ] M09/M11: Per-piece acquisition cost, purchase-paid allocations, supplier dues/unallocated status.
- [ ] M10: Paid expenses/proof and reconciled direct dress cost allocations.
- [ ] M11: Dashboard, dress fee/collection/customer-due/recovery metrics, owner review queues and reports.
- [ ] M13: Source outbox, durable worker, event rules, notification inbox and read status.
- [ ] M13: Reschedule/cancel invalidation, source rechecks, retries/deduplication, overdue resolution, catch-up and worker health.
- [ ] M12: Audit, authorization, backup and restore check.

## Minimum acceptance scenarios

Run financial and concurrency scenarios against the real database, not only mocked UI functions. Keep tests focused on cross-module invariants.

| Test | Input/action | Expected result |
|---|---|---|
| Product versus stock | Save RL-001, then receive 5 retail units | Save initially leaves stock zero; receipt increases to 5 |
| Retail totals | 1 x 12,000 less authorized 500; receive 11,500 | Invoice 11,500 before configured tax; stock 4; due zero |
| Save retry | Send identical sale action twice | Same invoice/payment; one stock deduction |
| Last-unit concurrency | Two independent confirmations for one remaining unit | Exactly one succeeds; stock never negative |
| Reprint | Simulate print failure, retry print by ID | Same document; no new sale/payment |
| Retail return | Inspect and return the sold item, then repeat request | One linked adjustment/refund; one eligible stock increase |
| Rental conflict | Simultaneously reserve same piece for overlapping buffered dates | Exactly one booking succeeds |
| Buffer boundary | First block ends at T; second starts at T | Allowed if piece otherwise eligible; starting before T rejected |
| Rental money | Fee 5,000; advance 2,000; deposit 1,000; pickup 3,000 | Fee due zero, fee paid 5,000, deposit held 1,000 |
| Return settlement | Damage 300; refund 700; repeat settlement | Deposit zero, one charge/deduction/refund; piece cleaning |
| Cleaning / overdue | Attempt handover of cleaning or unreturned piece | Handover blocked; affected future booking flagged |
| Dress usage log | 3 actual handovers, 2 future bookings; retry pickup and return | Times rented 3, upcoming 2; no duplicate increment |
| Piece versus style | Same design has RL-R01 and RL-R02 | Separate histories; style grouping explicitly aggregates both |
| Dashboard drill-down | Select most-rented or upcoming dress | Correct physical dress log and linked bookings open |
| Dress finance example | Cost 12,000; care 1,500; performed-rental fee collections 13,000 | Remaining recovery 500; supplier/customer dues separate |
| Future money | Future advance 1,000 and deposit 2,000 | Shown separately, excluded from eligible recovery collections |
| Cost allocation | One cleaning expense assigned across multiple dresses | Correct piece shares; one expense globally |
| Unallocated purchase payment | Supplier invoice paid partly with several dresses | No invented per-piece purchase paid/due |
| Background reminder | Due booking while all browsers closed | Durable worker creates one authorized in-app alert |
| Reschedule/cancel | Change source before old reminder runs | Stale reminders superseded; source state/revision rechecked |
| Read versus resolve | Read overdue-return alert, then actually return dress | Read does not resolve; return resolves return task, payment task remains if due |
| Notification recovery | Restart worker after missed runs; replay same event | Current overdue task, no duplicate/flood of obsolete reminders; worker health visible |
| Custom payment | Estimate/final 15,000; advance 5,000; delivery 10,000 | Order charge 15,000, received 15,000, due zero |
| Measurements | Change customer's newer order measurements | Earlier order snapshot unchanged |
| Material usage | Issue 2 metres twice with same action key | Only 2 metres deducted; separate new issue uses a new key |
| Purchase | Fabric 4,000 + lining 1,000; paid 2,000 | Stock received once; supplier due 3,000 |
| Expense | Paid electricity 2,400 | One expense and one cash outflow; no duplicate purchase expense |
| Cancellation | Cancel reserved rental with recorded owner refund decision | Reservation released, money/deposit disposition recorded, retry safe |
| Permissions | Tailor calls refund/price/settings endpoints directly | Denied on server; assigned order progress still allowed |
| Reports | Query the fixtures' charges, receipts and deposits | Each reconciles to source records; deposits excluded from fee income |
| Recovery | Restore database plus protected images to isolated location | Customer, invoice, rental balance and images usable |

## Simple user interface

Keep navigation: Home, Products & stock, New bill, Rentals, Custom orders, Customers, Purchases, Expenses, Reports, Notifications, Settings. Add a bell/inbox and source-linked task lists. Use a reusable detail page per order and a full per-dress cost/history page. Show purchase supplier due, customer due, cost recovery and deposit separately. Use plain labels, visible save status, inline errors and large touch targets.

## Details to settle before real use

These do not prevent sample-data coding. Keep them configurable or clearly pending: rental cancellation/late/damage rules; permitted credit/discounts; approved tax mode/rates; invoice identity/numbering; printer model; timezone/currency; staff accounts; existing opening stock; backup location and retention. Branches, offline edition, Tally and direct filing remain outside this pilot.
