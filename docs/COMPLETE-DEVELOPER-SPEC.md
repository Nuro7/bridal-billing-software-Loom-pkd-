# Boutique OS: complete module-wise developer specification

## 1. Purpose, scope and source status

Build a single-boutique application for retail sales, physical-dress rentals and custom tailoring. The owner must be able to follow every dress from purchase to use, customer collection, care and eventual retirement, and see which pieces need commercial or operational attention. Staff need an in-app notification centre for bookings and deadlines.

This specification combines the previously reviewed PDF requirements with the user's explicit written client clarifications. It supersedes the earlier suggestion that dress cost analysis and notifications could wait. The voice recordings have not been reliably transcribed, so no unverified audio wording is included as an approved requirement. The application has not yet been implemented in this workspace.

Interpretation: "how much the item rendered for" means the rental price agreed for each booking and the cumulative rental charges. Display both so the owner can see historical rates as well as total performance. "How much they will need to get" includes customer balances and the remaining acquisition/care cost recovery target; those are separate numbers. "Which items should be moved" is treated as a need for performance-based owner review, such as promote, display differently, reprice or retire. It does not establish a multi-branch transfer requirement.

## 2. Application structure and staff access

Use one application and a relational database, with modules as folders and shared server-side transaction services. Reuse customer selection, item selection, payment collection, document printing, date filtering and audit components. Do not choose multiple separately deployed services for the initial build.

Navigation: Home; Products & stock; New bill; Rentals; Custom orders; Customers; Purchases; Expenses; Reports; Notifications; Settings. A dress detail is reached from the product list, rentals, reports or dashboard.

Owner: all modules, purchase/cost analytics, staff/settings, financial adjustments and commercial decisions. Counter: assigned operational tasks, customers, permitted billing/rental/custom actions and payment collection. Tailor: assigned orders, relevant measurements, production stages and task reminders. Enforce access on the server and on notification links; hiding a menu is insufficient. Owner-only purchase cost and cost-recovery fields must not leak through counter/tailor API responses or exports unless explicitly authorized.

## 3. Module breakdown

| ID | Module | Screens / principal output | Depends on |
|---|---|---|---|
| M01 | Access and business settings | Login, roles, boutique identity, billing/tax configuration | Database/auth |
| M02 | Customers | Search/add/edit, customer history and balances | M01 |
| M03 | Product catalogue | Photo, style, variants, service flags, price defaults | M01 |
| M04 | Inventory and physical dresses | Receipts, rental piece registration, stock/care/activity ledger | M03 |
| M05 | Money and documents | Charges, payments, deposits, invoices, refunds, print/reprint | M01, M02 |
| M06 | Retail billing | Draft bill, confirm sale, payment, inspected return | M02-M05 |
| M07 | Rental operations | Calendar/availability, reserve, pickup, return, settle, care | M02-M05 |
| M08 | Custom tailoring | Design, measurements, milestones, material issue, delivery | M02-M05 |
| M09 | Suppliers and purchases | Purchase receipt, piece cost, supplier payments/outstanding | M03-M05 |
| M10 | Expenses and dress costs | Boutique expenses, cleaning/repair, attributable cost allocation | M04, M05 |
| M11 | Dashboard, dress analysis and reports | Per-dress finances/log, rankings, attention lists, exports | M04-M10 |
| M12 | Audit, corrections and recovery | Change log, reversals, backups and restoration | All |
| M13 | Events, alerts and notifications | Bell/inbox, reminders, event tasks, overdue escalation | M01, M04-M10, M12 |

### M01. Access and settings

Fields: boutique identity/address/contact, currency, timezone, document prefixes, approved tax mode/rates, fixed staff roles, permitted discount/credit rules, rental cleaning buffer, notification lead times and task recipients. Use established framework authentication. Do not embed tax rates from illustrative prices; sample documents must be visibly marked until the business configuration is approved.

Output: authenticated staff session, authorized actions and consistent saved document identity. Owner configures policies; the application does not invent cancellation charges, late fees or customer messaging permissions.

### M02. Customers

Fields: required name, optional normalized phone, address and notes. Search before creating; warn about possible duplicates without rejecting legitimate shared family numbers. History links sales, rental bookings, custom orders, receipts, refunds and outstanding balances. Measurements are order-specific snapshots, with explicitly confirmed copying from earlier orders.

Output: one reusable customer record across all services. Customer dues derive from source charges and allocated payments rather than an editable balance field.

### M03. Product catalogue

Fields: photo, unique style code, name, category, size/colour variants, Sell/Rent/Customize flags, default sale price, default rental fee, customization estimate, default deposit and reorder level. Historical bookings/invoices retain the actual agreed rates even if defaults change.

Distinguish product/style, variant and physical rental piece. Two identical outfits share a style but have separate piece IDs, purchase costs, rental logs and care histories. Saving a product creates no stock.

### M04. Stock and dress lifecycle

Retail uses quantity by variant. Materials use fixed units and decimal quantities, such as metres. Rental stock uses unique physical piece codes and individual condition/accessory records. Receive opening stock separately from supplier purchases. Post every receipt, sale, eligible return, material issue and adjustment to a dated stock ledger, once per source action.

Each physical rental dress has acquisition date/source, assigned purchase cost, purchase-payment allocation status, current care state and event history. Maintenance states are available, cleaning, repair or retired. Actual possession and date reservations are separate facts, allowing multiple non-overlapping future bookings without displaying every reserved piece as currently out.

### M05. Payments, charges, deposits and documents

Store money as integer paise and quantities as fixed-precision decimals. Keep charges, receipts, allocations, credits/refunds and deposits distinct. Methods: cash, UPI or bank/other with optional reference. A manual UPI entry records staff confirmation; it is not a payment gateway integration.

Show charge total, allocated receipts, remaining due, separately held deposit and any refund payable. Custom/rental advances are applied once against the same source. A refundable deposit is not rental income. If a deposit settles an approved damage charge, record the charge and linked deposit deduction; do not duplicate it as a second cash receipt.

All stock/money/state/document writes for a business action commit atomically. Protect with role checks, input validation and idempotency keys. Save first, then print. Reprinting a saved document never creates a new sale, rental or payment. Confirmed records use linked corrections rather than destructive editing.

### M06. Retail sales

Flow: customer -> select/scan item -> quantity/price -> authorized discount -> configured tax/total -> collect payment -> confirm -> saved invoice/print. Recheck and lock stock at confirmation; drafts do not deduct stock. Optional credit sales require explicit permission and payment due date.

Returns reference the original invoice/line, remaining returnable quantity, inspection and approved refund/credit. Restock only saleable inspected quantities. Returned quantities and amounts cannot exceed the remaining eligible original quantities/charges. Repeat requests cannot repeat refunds or restocking.

### M07. Rentals and individual dress logs

Fields: customer, physical dress, booked pickup/return timestamps, cleaning buffer, agreed rental fee, advance, deposit, payment due date and notes. Flow: availability -> reservation/receipt -> actual pickup/balance -> actual return/inspection -> approved extra charges/deposit settlement -> cleaning/repair -> available after inspection.

Enforce reservation conflicts inside the database transaction, using half-open intervals `[pickup, return + buffer)`. Overlap checks must work under simultaneous counter requests. Rescheduling rechecks availability. An overdue unreturned dress blocks unsafe handover and flags any affected next booking. Cleaning/repair requires actual completion before handover.

Booking states: reserved, picked_up, returned, settled, cancelled. Care state and payment state remain separate. Record actual pickup/return even if financial settlement is pending. A dress's times-rented count increases once at actual handover; a future booking, reprint, payment, extension or return never increments it. A cancellation before handover does not count. Keep the real usage history after a financial refund.

Each dress page includes its complete rental list: customer/booking link, booked and actual dates, agreed fee, collected amount, outstanding amount, deposit movements, inspection photos/accessories and staff activity. Upcoming reservations and past handovers appear separately. Owner decisions about promotion, repricing or retirement are recorded as review notes/tasks; the system does not silently alter prices or retire inventory.

### M08. Custom tailoring

Fields: customer, style/reference photo, design notes, per-order measurements with units, estimate/final price, advance, assigned tailor, trial date, delivery date and payment due date. Stages: confirmed -> cutting -> stitching -> trial -> alteration -> ready -> delivered; trial may move directly to ready, and alteration may return to trial.

Issue materials once through the stock ledger. Save trial/alteration notes and stage history. Delivery checks readiness and financial settlement or authorized credit. Final invoice applies prior advances once. Cancellation preserves material usage, approved charges, refunds and history. Generate milestone reminders and overdue production alerts through M13.

### M09. Purchasing and suppliers

Fields: supplier, invoice number/date, received item/quantity/unit, cost, attributable acquisition charges, paid-now amount and optional supplier due date. Prevent duplicate supplier/invoice combinations. Receipt posts stock and supplier obligation once; later payments reduce that obligation without receiving stock again.

For rental pieces, allocate each purchase line's acquisition cost to the actual pieces received. Store the allocation and any approved correction. Invoice-level payment alone does not prove how much was paid for one dress when an invoice contains several items. Allocate payments to lines/pieces using an explicit recorded rule; otherwise show piece-level purchase-paid as "not allocated" and link to invoice totals. Never show an unallocated amount as zero.

Opening-stock dresses may have a documented historical cost and payment status. If unknown, show unknown and suppress misleading recovery calculations. Do not fabricate supplier invoices or payments for opening stock.

### M10. Expenses and direct dress costs

Record boutique expenses with category, date, amount, method, notes and receipt/proof. Track cleaning, repair and other directly attributable dress costs by piece and date. Link a dress cost to an existing expense/purchase allocation where appropriate; do not create a duplicate expense just to display it on the dress page.

When a bill covers several dresses, recorded allocations must reconcile to the original expense and cannot exceed it. Show cost incurred separately from cost paid where credit is supported; pilot expenses may be paid-only. Ordinary boutique overhead stays in boutique reports unless an explicit allocation method is added. Do not call direct dress contribution the boutique's accounting profit.

### M11. Dashboard, per-dress analysis and reports

Owner home shows: today's tasks, currently out, available dresses, due/overdue returns, pickups, upcoming trials/deliveries, customer dues, supplier dues, deposits held and unresolved alerts. Each summary links to a filtered source list.

The dress analysis table contains photo/code, state, purchase cost, purchase amount paid/unallocated, supplier due/unallocated, times rented, rental fee billed, rental collections, customer due, direct care costs, cost recovery target remaining, last rental, next booking and review flag. Support search, category/size/colour, piece/style grouping, date range and sorting. Owner cost fields follow permissions.

Required dress sections: Overview; Purchase & cost; Rental history; Money; Upcoming bookings; Condition & care; Activity; Alerts/review notes. Clearly distinguish lifetime financial recovery from period performance. Rental count periods use actual pickup time, collections use receipt/refund dates and billed totals use charge/credit dates; explain those bases on the screen.

Performance views: most rented; highest rental collections; customer balances to collect; low usage/long idle; not-yet-recovered cost; high care cost; overdue/unavailable; upcoming demand by confirmed reservations. Use configurable review thresholds and display the reason, date window and data completeness. Long-idle calculations exclude newly acquired pieces until a minimum observation window; report cleaning/repair downtime separately. A small raw count is not proof of low market demand. These are review queues, not automatic disposal, markdown or transfer instructions.

Other reports: retail sales, rentals, tailoring, receipts/refunds by method, customer outstanding, supplier outstanding, stock movements, purchases, expenses, direct dress costs, deposits and configured tax detail. CSV export and printable saved documents are initial outputs. Native Excel and accounting integrations can follow later.

### M12. Audit, corrections and recovery

Keep actor/time/source and relevant changes for money, stock, costs, dates and stages. Cost corrections are owner-only and traceable. Event history remains append-only with explicit corrections. Protect uploaded photos, proofs and measurements. Back up both database and files and verify restoration into an isolated environment before live use. When internet access fails, clearly pause cloud posting and never pretend a draft is a saved bill.

### M13. Alerts, calendar and notifications

Required delivery channel is inside the software: notification bell with unread badge, notification inbox, Today/Upcoming/Overdue task lists, dashboard warnings and alerts on the relevant dress/order page. Customer WhatsApp/SMS/email is a separate integration and is not required by the stated in-software request.

See section 6 for event rules, lifecycle and background processing. Notifications link to the exact order, piece or document and an authorized next action, not only a generic warning page.

## 4. Exact financial labels and calculations per dress

| Screen field | Meaning / source |
|---|---|
| Acquisition cost | Recorded cost allocated to the physical dress, including explicitly allocated acquisition charges |
| Paid toward purchase | Supplier payment allocations to this piece; unknown/unallocated must be labelled |
| Supplier balance due | Net acquisition obligation less allocated supplier payments/credits, only when allocation is complete |
| Current default rental price | Price offered for a new booking; not the historical price for all rentals |
| Agreed rental fee | Booking-specific rate/discount snapshot |
| Rental fee billed | Net posted rental fee charges/credits; scheduled/unperformed bookings shown separately |
| Rental fee collected | Net payments/refunds allocated to rental fee charges, split between performed/current uses and future-booking advances |
| Customer balance due | Net source charges less applied receipts/credits; separate extra-charge dues from fee dues |
| Deposit held | Deposit receipts minus approved deductions and refunds; never rental income |
| Direct care costs | Net cleaning/repair costs attributable to the piece; do not subtract a linked expense twice |
| Cost recovery basis | Known acquisition cost plus known direct dress costs, net of applicable cost reversals |
| Recovery collections | Net rental-fee collections for actual handovers/performed uses; future-booking advances, tax and refundable deposits excluded |
| Amount still to recover | max(cost recovery basis - recovery collections, 0) |
| Collections above recovery basis | max(recovery collections - cost recovery basis, 0); operational indicator, not net accounting profit |

Use consistent tax treatment for cost comparison and show a configuration/data-completeness warning where the basis is not established. Tax amounts are not part of rental fee collections in the recovery metric. Extra late/damage charges are a separate subtotal; include them in recovery only if the owner explicitly selects and labels that policy. Customer amounts still owed are not money already recovered.

Example, illustrative amounts before tax: acquisition cost Rs 12,000; supplier paid Rs 9,000; supplier due Rs 3,000. Six actual rentals have net fees Rs 15,000; fee receipts Rs 13,000; customer fee due Rs 2,000. Direct care costs Rs 1,500. Cost recovery basis is Rs 13,500 and amount still to recover is Rs 500. A future booking advance Rs 1,000 and deposit held Rs 2,000 appear separately; neither reduces that recovery target. If the Rs 2,000 customer balance is later collected, eligible collections become Rs 15,000 and collections above the basis become Rs 1,500. Supplier due remains a separate obligation until actually paid.

For a historical period recovery calculation, include only costs and eligible collections posted as of the period end; do not mix future expenses into past snapshots. Period-only fee totals are not interchangeable with lifetime recovery totals. If acquisition or care costs are unknown/incomplete, show a partial-data warning or suppress recovery rather than pretending the cost was zero.

## 5. Dress page and dashboard interaction

```text
Owner Dashboard                Period: This month       Notifications (5)
[Pickups] [Due returns] [Customer due] [Supplier due] [Unresolved alerts]

Dress analysis
Photo / code | Cost | Rented | Collected | Customer due | Still to recover
RL-R01       | ...  | ...    | ...       | ...          | ...
Select row -> exact physical dress page

Dress RL-R01
[Purchase cost] [Purchase paid] [Supplier due]
[Times rented] [Rental billed] [Collected] [Customer due]
[Care cost] [Remaining recovery] [Deposit held separately]
Upcoming pickup / return / cleaning deadline
History | Costs | Payments | Bookings | Condition | Activity | Alerts

Review queues: Most rented | Idle | Recover cost | Needs repair | Upcoming
```

Show a short explanation beside ambiguous fields. The owner can open every number's supporting records. Changing dashboard filters never edits source transactions. No manually entered "total rentals" or "profit" field is used as the source of truth.

## 6. Event and notification rules

Lead times below are proposed configurable defaults, not client-specified exact intervals. Use boutique-local dates/times displayed to staff, store consistent timestamps, and define a default cutoff time when a form takes a date only.

| Event | Trigger / proposed timing | Recipient / action |
|---|---|---|
| Rental booked | Reservation committed | Owner/counter; view booking, prepare outfit |
| Pickup approaching | 24 hours before, plus Today task at pickup date | Counter; check outfit/readiness and balance |
| Pickup missed | Scheduled pickup passed, booking still reserved | Counter; review/reschedule/contact decision |
| Return approaching | 24 hours before, plus Today task | Counter; inspect return when received |
| Return overdue | Return deadline passed and no actual return | Counter/owner; resolve return, inspect affected next booking |
| Cleaning/repair deadline | Expected completion approaching/passed or before next pickup | Assigned staff/owner; complete care or resolve readiness risk |
| Next booking at risk | Prior rental overdue or care not ready for next booking | Owner/counter; urgent linked readiness alert |
| Customer payment due | Explicit due date approaching/passed and amount remains due | Counter/owner; open balance and record collection |
| Deposit settlement pending | Returned rental still has a pending approved settlement | Counter/owner; inspect and settle once |
| Custom trial | 24 hours before and Today task | Assigned tailor/counter; trial preparation |
| Custom delivery | 24 hours before; overdue if not delivered by deadline | Tailor/counter; stage, readiness and balance review |
| Supplier payment due | Explicit supplier due date approaching/passed | Owner; review/pay obligation |
| Stock low | Quantity crosses configured reorder threshold | Owner/counter; review stock/purchase |
| Dress performance review | Owner-configured evaluation window/threshold, or manual review task | Owner; view evidence and record decision |

Lifecycle: event -> scheduled reminder or immediate task -> active -> resolved or superseded. Track read/unread independently per recipient. Marking an alert read does not return a dress, collect payment or resolve the task. Snooze changes reminder timing; it does not change the booking deadline or stop an overdue status.

On reschedule, increment source schedule revision, supersede old future jobs and create current ones. On cancellation, pickup, actual return, payment or delivery, resolve only the corresponding obsolete reminder/task. A return resolves return-overdue even if deposit settlement remains pending; the deposit task stays separate. Validate current source state and revision again immediately before publishing an alert. A stale worker must not issue a reminder for an already completed/cancelled event.

Use a durable background scheduler that runs while no browser is open. A browser-only timer is insufficient. Transactional outbox events are saved with booking/payment changes; workers retry safely and materialize reminders. Use a unique source + revision + rule + due_at + recipient key to avoid duplicates. For continuous overdue conditions keep one active task and update it; don't create a new unread duplicate on every polling cycle. If an owner chooses repeated escalation, use explicit escalation occurrences.

On worker restart, process eligible missed reminders and overdue checks. If several obsolete approaching/Today reminders have passed, collapse them into the current overdue/task state rather than flooding the inbox. Persist schedule execution/error status, bounded retry/backoff and a failed-job view. Owner should see if the notification worker has stopped; do not display "all clear" as evidence that checks ran when the scheduler is unhealthy.

Inbox filters: unread/all, due today/upcoming/overdue/resolved, type, severity and assigned person. Avoid copying sensitive customer measurements/financial detail into broad notification payloads. Notifications inherit source permissions; unauthorized users cannot open them or infer private cost data.

## 7. Database records and service boundaries

Core records: business_settings, staff, customers, files, products, variants, materials, stock_balances, stock_movements, rental_pieces, sales/sale_lines, rentals, rental_inspections, rental_piece_events, piece_care_records, custom_orders, order_measurements, order_stage_history, material_issues, suppliers, purchases/purchase_lines, expenses, charges, customer_payments/payment_allocations, supplier_payments/supplier_allocations, deposit_entries, documents, adjustments, action_requests and audit_events.

Required additions for the clarified scope:

- `piece_acquisitions`: piece, purchase line or opening source, acquisition date, allocated cost and completeness/payment-allocation status; unique source allocation and audited corrections.
- `piece_purchase_payment_allocations`: source supplier payment allocation, piece/acquisition, allocated amount and recorded allocation basis; total never exceeds parent allocation or obligation.
- `piece_cost_allocations`: source expense/purchase line, piece, cost category/date, allocated amount and reversal link; reconcile to parent, avoid duplicate allocation.
- `dress_review_tasks`: piece, reason, period, threshold/data snapshot, assignee, owner decision, follow-up date and state. These are owner review decisions, not automatic inventory changes.
- `event_outbox`: unique business event ID, source/revision, type, payload, occurred_at, publish state and retry metadata.
- `notification_rules`: type, lead time, recipients/roles, enabled state and escalation/catch-up policy.
- `scheduled_notifications`: source, revision, rule, due_at, state, attempt count, lease/next retry and unique deduplication key.
- `notifications`: type/severity, source link, occurrence/due timestamps, active/resolved/superseded state and safe summary.
- `notification_recipients`: notification + staff unique, read_at, snoozed_until and acknowledgment metadata.
- `scheduler_runs`: started/completed time, watermark, health/error state and failure details safe for administrators.

Booking/order records need explicit due timestamps and schedule revision. A blanket reminder cannot infer a customer credit deadline that staff never entered. Add indexes for piece/pickup, piece/reservation interval, source allocation, recipient/read state and due job/state. Aggregate bookings, payments and costs separately before joining summaries to avoid multiplying totals.

Write services: receiveOpeningStock, receivePurchase, allocatePurchasePaymentToPiece, allocateDressCost, confirmSale, returnSale, reserveRental, rescheduleRental, pickupRental, recordRentalReturn, settleRentalReturn, cancelRental, startCare, completeCare, createCustomOrder, changeStage, issueMaterial, deliverCustomOrder, cancelCustomOrder, recordPayment/refund and create/updateReviewTask.

Read services: dressSummary, dressHistory, dressFinancials, dressPerformance, upcomingMovements, dashboard, outstandingReports, notificationInbox and calendar. Worker services: publishOutbox, scheduleReminders, processDueNotifications, reconcileOverdue and reconcileResolvedTasks. Money/stock/action keys remain server-side.

## 8. Acceptance criteria

1. Two dresses of the same style show independent purchase costs, payment allocations, rentals and care logs; style grouping explicitly sums them.
2. The worked financial example above reconciles exactly; deposits/future advances are displayed separately and excluded from cost recovery.
3. A purchase paid partly at invoice level shows no invented per-dress payment allocation; unknown cost prevents false recovery results.
4. A cleaning bill allocated across three dresses appears once in boutique expenses and once per appropriate allocated share in piece analysis.
5. Three actual handovers plus two future reservations show three uses and two upcoming bookings. Retrying pickup, reprinting, extending, returning or refunding doesn't create another use.
6. Concurrent reservations cannot overlap; two counters cannot sell the same last stock unit. Every monetary/stock action is retry-safe.
7. Historical booking rates remain unchanged after price edits. Counts, receipts and charge reports use their stated date bases.
8. Booking generates an in-app task; due reminders fire when all browsers are closed. Worker retries do not duplicate notifications.
9. Rescheduling/cancelling supersedes old jobs. A stale job rechecks state and cannot revive obsolete reminders.
10. Read/snooze does not resolve an overdue rental. Actual return resolves its return alert while an unpaid balance/deposit task remains open.
11. A worker restart catches up current tasks without emitting a flood of obsolete reminders; failure is visible to the owner.
12. Completing care, paying a balance and delivering a custom order resolve their own alerts and refresh the dashboard.
13. Owner sees cost analysis; unauthorized staff cannot retrieve it through direct endpoints, notifications or exports.
14. Every dashboard number and notification drills into the correct source record; linked corrections and backup recovery remain verifiable.

## 9. Build order and two-day boundary

Order: foundation/access -> customers/catalogue -> stock/piece acquisitions -> shared money/documents -> retail -> rentals/dress event log -> custom orders -> purchases/cost allocation -> dress dashboard -> notification scheduler/inbox -> integration/recovery checks.

For two days, prioritize a working sample-data pilot: simple forms/tables, three core service flows, piece costs and balances, dress history, printable saved documents, fixed alert rules, a real background worker and an in-app inbox. Build the scheduler/outbox foundation as source events are implemented rather than adding unreliable browser timers at the end.

Day 1 target: foundation, customer/product/piece acquisition records, stock, money, retail and initial event outbox. Day 2 target: rentals, tailoring, dress finances/dashboard, essential due/overdue notifications, source reconciliation and critical tests. This larger scope may exceed two eight-hour days; unfinished features must be identified, not represented as working.

Defer elaborate charts, predictive recommendations, automated repricing/disposal, multi-branch transfers, offline sync, native Excel, accounting/direct filing connections, printer SDKs and external WhatsApp/SMS/email. Required per-dress finances, actual usage history and in-app booking/deadline alerts remain core scope. Simple customer dues and supplier/expense screens should reuse the shared ledger services; if a core feature or its correctness check remains incomplete, keep the pilot on sample data.

## 10. Implementation handoff

Use this document as the complete scope for coding. Before each module, identify its source records, permitted roles, screen actions, transaction boundaries and acceptance criteria. Deliver working flows and record remaining gaps. Do not substitute static dashboard numbers or browser-only reminder timers for working records and background processing. Confirm business-specific tax, cancellation, late/damage, due-date and cost-allocation policies with the owner as configuration before real use.
