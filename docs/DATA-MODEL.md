# Data model and service contracts

This is a schema specification for implementation, not an executable migration. Choose concrete SQL/types to match the application's existing framework. Every business table needs an ID, created_at and created_by; mutable records also need updated_at and version for concurrency checks. All timestamps are stored consistently and displayed in the configured boutique timezone.

The [complete developer specification](COMPLETE-DEVELOPER-SPEC.md) is the consolidated handoff for all 13 modules, exact dress financial definitions and notification lifecycle rules.

## Core records

| Record | Important fields / constraints |
|---|---|
| business_settings | Business identity, currency, timezone, tax mode, numbering prefixes, cleaning buffer, reminder defaults and performance thresholds |
| staff | Auth user ID unique, role: owner/counter/tailor, active |
| customers | Name, normalized phone searchable, address, notes |
| files | Storage key, MIME, size, owner/source reference, access policy |
| products | Code unique, name, category, photo file, sell/rent/customize flags, active |
| variants | Product ID, size, colour, SKU unique, prices in paise, reorder quantity |
| materials | Code unique, name, fixed base unit |
| stock_balances | Variant OR material ID, quantity, version; one row per tracked item |
| stock_movements | Item ID, signed decimal qty, unit, actual unit cost, source type/ID/line, reason; unique posting source |
| rental_pieces | Variant ID, piece code unique, maintenance state, condition, accessories |
| sales | Customer, draft/confirmed/reversed, totals, document ID |
| sale_lines | Sale, variant, quantity, description/price/tax snapshots, discount, totals |
| rentals | Customer, piece, pickup/return/blocked-until timestamps, status, fee and deposit target, actual pickup/return dates |
| rental_inspections | Booking, pickup/return inspection, condition, accessories, photo IDs, actor |
| rental_piece_events | Piece, optional booking, event type, occurred_at, actor, note/photo references; unique booking handover event; append authorized corrections |
| piece_care_records | Piece, cleaning/repair type, start, expected/actual completion, state, notes |
| piece_acquisitions | Piece, purchase line or documented opening source, date, allocated cost, cost/payment completeness and corrections |
| piece_purchase_payment_allocations | Parent supplier payment allocation, piece acquisition, amount, explicit allocation rule; sums constrained to parent/obligation |
| piece_cost_allocations | Parent expense/purchase line, piece, category/date, allocated amount, reversal; no duplicate expense |
| dress_review_tasks | Piece, period, reason/threshold snapshot, assignee, owner decision/follow-up and state |
| custom_orders | Customer, reference file, design notes, estimate/final value, stage, tailor, trial/delivery dates |
| order_measurements | Custom order, field name, decimal value, unit; unique order+field |
| order_stage_history | Order, from/to stage, note, actor, date |
| material_issues | Custom order, material, quantity/unit, stock movement ID unique |
| suppliers | Name, phone, address |
| purchases | Supplier, supplier invoice number/date, status, total; unique supplier+invoice number |
| purchase_lines | Purchase, variant OR material ID, quantity/unit, unit cost, totals |
| expenses | Category, date, amount, method, proof file, reversal reference |
| charges | Customer, source sale/rental/custom, category, amount, reversal reference |
| customer_payments | Customer, method, amount, reference, received/refunded, action key |
| payment_allocations | Payment, charge/source, amount; allocation sum cannot exceed receipt or remaining charge |
| supplier_payments | Supplier, amount, method, reference, date, action key |
| supplier_allocations | Supplier payment, purchase, amount |
| deposit_entries | Rental ID, receipt/deduction/refund, amount, method/reference, linked charge for deduction |
| documents | Unique number, type, source, immutable totals/lines/business identity snapshot, issued_at |
| adjustments | Original source/line, returned quantity, approved amount, reason, disposition, related refund/credit |
| action_requests | Action scope+key unique, request fingerprint, result source ID |
| audit_events | Actor, action, source, timestamp, changed fields |
| event_outbox | Unique source event/revision, type, timestamp, payload, publication state and retry data |
| notification_rules | Type, lead time, roles/recipients, enabled, catch-up/escalation settings |
| scheduled_notifications | Source/revision, rule, due_at, state, attempt/lease/retry metadata, deduplication key |
| notifications | Type/severity, safe summary, source link, due/occurrence time, active/resolved/superseded |
| notification_recipients | Notification + user unique, read_at, snoozed_until, acknowledgment |
| scheduler_runs | Start/end, watermark, health and last error; owner-visible worker failure |

Use foreign keys and check constraints for nonnegative prices, positive receipt quantities and valid enum values. Never use a generic source_type/source_id pair without service validation that the referenced record exists. A normalized set of source-specific foreign keys is preferable where practical.

## Authoritative balances

- Retail/material on hand = sum of posted stock movements. If caching in stock_balances, update cache and ledger together and reconcile them.
- Customer due = active charges minus allocated receipts and applied credits. Deposit receipts do not reduce fee due.
- Supplier due = confirmed purchases minus allocated supplier payments and supplier credits.
- Deposit held = deposit receipts minus deductions minus refunds. Never negative. A deduction is linked to the approved charge it settles.
- Custom delivery due = final agreed charge minus prior allocated advance/payments. Preserve estimate history; do not post estimate and final amount as two full charges.
- Rental piece availability = maintenance eligibility plus absence of conflicting active reservations. Overdue open pickups require explicit blocking/attention.
- Times rented per physical piece = distinct actual handovers, with explicit mistaken-handover reversals applied. Future bookings and pre-handover cancellations are excluded; returns and fee refunds do not erase real usage. Period counts use actual pickup time. See [dress tracking](DRESS-TRACKING.md).
- Acquisition obligation, purchase payment allocated to the piece, supplier due, customer due and remaining investment recovery are separate balances. Unallocated invoice payments do not establish per-piece amounts paid/due.
- Cost recovery basis = known acquisition cost + known direct dress costs. Remaining recovery = max(basis - net eligible rental fee collections for actual handovers/performed uses, 0). Exclude future-booking advances, tax and refundable deposits. Flag incomplete costs; never assume unknown costs are zero. See the complete specification for consistent tax treatment and examples.

## Atomic business actions

Each action verifies authenticated actor/role, validates input, checks a unique idempotency key and executes one database transaction. Reusing a key with a different payload must fail. All locks and constraints are held until commit; do not rely on a UI availability check.

Relevant business actions also persist event_outbox entries within that transaction. Worker scheduling and notification publishing must be idempotent and recheck source revision/state. Booking/order/payment deadlines are explicit fields, with a schedule revision incremented on changes. Read/snooze never substitutes for business completion. Outstanding balance tasks resolve only after source balances change.

| Service action | Writes inside its transaction |
|---|---|
| receiveOpeningStock | Stock ledger + balance + audit; no supplier obligation |
| receivePurchase | Purchase + lines + stock movements/balances + supplier payment/allocation + audit |
| confirmSale | Lock affected stock rows in stable order, validate qty, sale/lines + charges + payment allocations + stock deductions + document + audit |
| returnSale | Lock original line/return totals, validate qty, linked credit/refund + eligible stock movement + document + audit |
| reserveRental | Lock piece, validate maintenance/overlap, booking + fee charge + advance allocation + deposit receipt + receipt document + audit |
| pickupRental | Lock booking/piece, validate booking/date/condition and due, record fee receipt + inspection + actual pickup + unique handover event + state change + audit |
| settleRentalReturn | Lock booking/deposit balance, inspection + actual return/event + approved extra charge + deposit deduction/refund + piece cleaning/care record + settlement document + audit |
| cancelRental | Lock booking, validate state, record approved adjustment/refund + deposit disposition + reservation release + audit |
| createCustomOrder | Order + measurement snapshot + agreed charge + advance allocation + receipt document + audit |
| issueMaterial | Lock material balance, positive qty check, material issue + stock deduction + audit |
| deliverCustomOrder | Lock order, ready-state check, final charge adjustment + payment allocation + delivered state + final document + audit |
| cancelCustomOrder | Lock order, approved charge/advance adjustment + linked refund + cancellation state + audit; consumed material is not automatically restocked |
| allocatePurchasePaymentToPiece | Lock parent allocation and piece obligation; validate remaining sums; allocation + audit + event |
| allocateDressCost | Lock original expense/purchase source; validate total shares; piece cost allocation + audit + event, without creating duplicate expense |
| rescheduleRental | Lock booking/piece; recheck conflicts; increment schedule revision; dates + audit + outbox event superseding prior jobs |
| createOrUpdateReviewTask | Owner authorization; evidence snapshot + decision/follow-up + audit/event; no automatic price or inventory change |

For rental concurrency use a database range exclusion constraint where supported, or serialize reservation writes using the piece row lock and repeat the overlap query after acquiring the lock. Every reservation/cancellation/date-change path must follow the same locking protocol. State changes cannot bypass these services.

## Suggested request boundaries

These names describe contracts, not a required HTTP framework. All writes use POST/PATCH, validated payloads, authorization and action keys where they post money or stock.

```text
customers:       search, create, update, history
catalogue:       list, create, update, addVariant, uploadPhoto
inventory:       balances, movements, receiveOpeningStock, adjustStock
sales:           createDraft, confirm, getDocument, return
rentals:         availability, reserve, pickup, return, settle, cancel
dress-tracking:  dressHistory, dressSummary, mostRented, upcomingMovements,
                 dressAttention, dressFinancials, dressPerformance,
                 startCare, completeCare, reviewTasks
custom-orders:   create, updateDesign, confirmMeasurements, changeStage,
                 issueMaterial, deliver, cancel
purchasing:      suppliers, receivePurchase, paySupplier, allocatePaymentToPiece
expenses:        create, list, reverse, allocateDressCost
reporting:       dashboard, sales, receipts, outstanding, stock, deposits, exportCSV
notifications:   inbox, markRead, snooze, rules, calendar
workers:         publishOutbox, scheduleReminders, processDueNotifications,
                 reconcileOverdue, reconcileResolvedTasks
settings:        get, update, staffRoles
```

Pagination and date filters belong on list endpoints. Validate uploaded files on the server and authorize every download. Never expose database administration credentials or private storage keys to the browser. Validate rich notes as plain text or sanitize display. Audit logs should avoid duplicating unnecessary measurement/phone data.
