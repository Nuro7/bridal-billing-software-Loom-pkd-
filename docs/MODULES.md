# Boutique OS: module blueprint

The primary consolidated handoff is [COMPLETE-DEVELOPER-SPEC.md](COMPLETE-DEVELOPER-SPEC.md), covering all 13 modules and the latest confirmed per-dress financial analysis and in-app notification requirements.

## Delivery boundary

Build a single-branch, online pilot first. All PDF example prices are before tax. Do not silently treat this as a confirmed tax configuration. Implement configurable tax fields and require owner/accountant configuration before issuing real invoices; sample mode must label documents as samples.

Two days means simple forms, lists, search and printable documents. It does not mean every illustrated screen needs its own page. Reuse the same customer picker, product picker, payment form and print component.

## Module map

| ID | Module | Screens / actions | Depends on | PDF pages |
|---|---|---|---|---|
| 01 | Access and settings | Login, business details, staff role, numbering, tax mode | Foundation | 21 |
| 02 | Customers | Search, add/edit, history, outstanding | 01 | 8 |
| 03 | Product catalogue | List, photo, variant, service flags, prices | 01 | 2-5 |
| 04 | Inventory | Opening receipt, retail/material ledger, rental pieces, adjustments | 03 | 5-7 |
| 05 | Payments and documents | Receipts, balance, deposit ledger, saved invoice, reprint | 01, 02 | 10, 12-14, 18 |
| 06 | Retail sales | Bill, discount, payment, confirmation, linked return | 02-05 | 9-10, 22 |
| 07 | Rentals | Availability, booking, pickup, return, settlement, cleaning | 02-05 | 11-14, 22 |
| 08 | Custom orders | Design, measurements, dates, stages, materials, delivery | 02-05 | 15-18, 22 |
| 09 | Purchasing | Supplier, invoice, receive stock, payment, balance | 03-05 | 7 |
| 10 | Expenses and direct dress costs | Category, amount, proof, reconciled dress cost allocations | 01, 04, 05 | 19; client update |
| 11 | Dashboard and dress analysis | Piece costs/payments/recovery, rental history, performance review, tasks, reports | 04-10 | 1, 20; client update |
| 12 | Recovery and audit | Change history, backup/recovery procedure, exception records | All | 21-23 |
| 13 | Events, alerts and notifications | In-app inbox, booking events, scheduled due/overdue tasks and readiness warnings | 01, 04-10, 12 | Written client clarification |

## 01. Access and settings

Use existing framework authentication rather than writing your own authentication system. Provision staff accounts through the owner. Store business name, address, invoice identity, currency, timezone, tax configuration, document prefixes and rental cleaning buffer.

Owner can manage settings, prices, discounts, cancellations, refunds, stock adjustments and reports. Counter staff can maintain customers and process permitted sales, rentals and custom orders. Tailor can view assigned custom orders, relevant measurements and update work progress; cannot change prices or financial records. Enforce this on server actions and file access, not only navigation.

Done when each role passes a direct request authorization check and a sample printed document uses saved business details. Advanced permission editors are later scope; fixed roles are sufficient for the pilot.

## 02. Customers

Fields: name (required), phone (optional), address and notes. Normalize phone for search and show potential duplicates without assuming all shared phone numbers identify one person. One customer has sales, rentals, custom orders and payment history. Customer history displays links to source documents rather than maintaining a second balance field.

Done when the same customer can be reused in all three service flows and outstanding amounts reconcile to saved transactions. Store measurements on each order; previous measurements may be copied only after staff confirms them.

## 03. Product catalogue

Fields: name, unique product code, category, photo, variants (size/colour), Sell/Rent/Customize flags, relevant prices, default deposit and reorder threshold. Purchase cost is an actual stock receipt cost; a catalogue cost can only be a default.

A product is a style. A variant identifies a size/colour. A rental piece identifies one physical outfit. Saving a product creates zero stock. Disabling a service stops new transactions without changing historical ones. Preserve historical price and description snapshots on document lines.

Done when a style can offer several services while retail quantities and rental pieces remain separate. Product photos and order references use protected file storage with authorized access, file size/type checks and generated filenames.

## 04. Inventory

Retail: receive quantity by variant and cost. Materials: receive decimal quantity in one defined unit, such as metres. Rental: register individual piece IDs, accessory checklist and condition. Use a stock movement ledger for opening receipts, purchases, sales, returns, material consumption and adjustments.

Every movement has a signed quantity, source reference, date, actor and reason. No negative retail/material balances. Owner-only adjustments require a reason. A purchase receipt must not be received again through Add stock. Use a unique source key for each posting.

Rental piece maintenance states: available, cleaning, repair, retired. Reservation dates are separate records, not a permanent Reserved flag on the piece. A piece can have several non-overlapping future bookings.

Done when opening 5 retail units and selling 1 leaves 4, and registering a rental piece never increases retail stock.

## 05. Shared payments and documents

Store money in integer minor units (paise for INR), never floating point. Store quantity using fixed precision decimals. Centralize line totals, authorized discount, configured tax calculation and rounding. One calculation service drives both screen and print totals.

Separate customer charges, payments allocated to charges, deposit receipts, deposit deductions and deposit refunds. A refundable deposit is a held liability, not sale income. Custom advances are payments against the order, not extra sales. Store cash/UPI/bank methods and optional reference; recording UPI does not imply online payment verification.

Save business action and financial records atomically before offering print. Reprint by document ID. Retrying a request with the same action key returns the same result. Saved documents retain number, price/tax snapshot and lines. Correct confirmed records using linked reversals/credit records instead of deleting them.

Done when repeated Save or failed printing cannot duplicate payment, stock movement or invoice. Browser A4 print is the pilot output; printer-specific thermal integration is later unless already available.

## 06. Retail sales

Flow: customer -> select/scan product -> quantity -> permitted discount -> review -> payment -> confirm -> print. Keyboard barcode scanners can feed the normal search box; camera scanning is optional.

Drafts do not reduce stock. Confirmation checks stock again inside the database transaction, issues the invoice, reduces stock and records payments. Allow partial payment only if explicitly enabled; expose outstanding amounts. Prevent paid amount exceeding total unless a separate change-given flow is implemented.

Return flow: select original invoice and line, validate remaining returnable quantity, inspect item, record approved refund/credit and stock disposition. Restock only inspected saleable quantity. Keep refund and credit distinct to avoid paying the same amount twice.

Done when two counters cannot sell the last unit and a returned line cannot be refunded twice.

## 07. Rentals

Flow: pickup/return dates -> available physical piece -> customer -> fee/advance/deposit -> reserve -> pickup and balance payment -> return inspection -> damage/late charge -> deposit settlement -> cleaning -> inspection -> available.

Booking states: reserved -> picked_up -> returned -> settled; reserved may become cancelled. A returned booking can have a pending settlement while its piece is already in cleaning. Piece maintenance status and booking payment status must remain independent.

Use half-open blocked ranges `[pickup_at, return_at + cleaning_buffer)`. Two ranges overlap when start A < end B and start B < end A. Check and enforce conflicts atomically at reservation. Include active picked-up bookings; an overdue unreturned piece must block new handover and be flagged for future affected bookings. Cleaning/repair pieces cannot be handed over, regardless of calendar prediction.

Example: fee 5,000; advance 2,000; deposit 1,000. Collect 3,000 at booking, collect remaining fee 3,000 at pickup. At return apply approved damage charge 300 against the deposit and refund 700. Fee receipts total 5,000; held deposit becomes zero; the damage charge remains separately traceable.

Cancellation records reason, policy decision, fee reversal and refund authorization. Release the reservation and settle or explicitly retain the deposit with a documented basis. Do not invent cancellation or late-fee policies from the sample screens. Pilot supports owner-entered approved charges; automatic policy engines are later scope.

Done when conflicting bookings are rejected, a double-click cannot refund twice and cleaning completion is required before another handover.

Client update: each physical dress must have a complete rental/activity log and a derived times-rented count. Count once at actual handover, preserve the count after return and exclude future/cancelled-before-pickup reservations. Show its next bookings, current whereabouts, condition and rental fee/payment breakdown. See [dress tracking](DRESS-TRACKING.md) for exact rules, screens and acceptance checks.

## 08. Custom tailoring orders

Fields: customer, optional style reference, protected reference image, design notes, order-specific measurement snapshot and unit, trial date, delivery date, agreed estimate, advance and assigned tailor.

Stages: confirmed -> cutting -> stitching -> trial -> alteration -> ready -> delivered. Trial can move directly to ready; alteration can return to trial. Record every transition and note. Owner/counter confirms ready status; tailor can update authorized production stages only.

Material issue records quantity and unit and reduces material stock once. Delivery requires ready stage, an agreed final value and balance settlement unless owner-authorized credit is enabled. Apply prior advance once. Changes to final price retain history; cancellation records consumed materials, approved charge and refund separately.

Example: final value 15,000; advance 5,000; collection at delivery 10,000. Total order value remains 15,000. Editing the customer's latest measurements must not alter this order's saved snapshot.

Done when an order moves through trial and delivery, material usage reconciles and the invoice applies all prior receipts once.

## 09. Purchases and suppliers

Supplier fields: name, phone and optional address. Purchase: supplier invoice number/date, stock lines, quantities/units, actual costs, total and paid-now amount. Record receipt, purchase obligation and supplier payment in one transaction. Supplier balance = purchase obligations minus allocated payments and linked credits.

Warn/block duplicate supplier invoice number for the same supplier. The opening-stock form must not create a supplier payable. Pilot uses fully received purchases; partial receipts and supplier returns can follow later.

Done when fabric 20 metres costing 4,000 plus lining 10 metres costing 1,000, paid 2,000, increases each material correctly and leaves supplier due 3,000.

## 10. Expenses

Fields: category, date, amount, method, notes and optional protected proof. Pilot expenses are paid immediately; unpaid expense liabilities are later scope. Owner-only reversal with reason. Inventory purchases are purchases, not duplicate expense entries.

Record cleaning/repair and direct dress costs with a link to the original expense/purchase and a reconciled piece allocation. One bill allocated to several dresses is still one boutique expense. Acquisition/payment allocations and direct care costs now support required per-dress cost analysis.

Done when a paid electricity expense of 2,400 appears once in expense and cash-out reports.

## 11. Dashboard and reports

Home shows Sell a dress, Rent a dress and Create custom order actions; billed today, pickups, overdue returns, trials/deliveries and low stock. Keep cash collected and billed value separately labelled.

Per-dress analysis is required pilot scope: acquisition cost, purchase amount paid/supplier due (or explicitly unallocated), actual rental rates/charges, rental collections, customer outstanding, direct care costs, remaining cost recovery, usage count and next booking. Show lifetime and period measures separately. Include most-rented, idle/low-usage, cost-recovery and operational review queues so the owner can decide what needs attention. Detailed behavior is in [DRESS-TRACKING.md](DRESS-TRACKING.md), with financial formulas and a worked example in the complete developer specification. Cost recovery is not accounting profit; deposits/future advances are separate.

Pilot reports: retail invoices, rental fees/charges, custom order value, cash receipts/refunds by method, customer outstanding, supplier outstanding, stock ledger/balance, purchases, expenses and held deposits. Filter by boutique-local date and source status. Export CSV first, with spreadsheet formula-injection protection for user-entered strings. Native Excel export is later scope.

Never sum invoices and their payments as revenue. Never count refundable deposits as revenue. Cash flow includes advances and deposits but shows them separately. Call outputs operational reports; do not label cash-in minus cash-out as accounting profit. Tax detail exports use configured saved tax snapshots; direct filing is outside pilot scope.

Done when each total has a drill-down to source records and the acceptance examples reconcile.

## 12. Exceptions, audit and recovery

Record actor, action, source ID, timestamp and financial/status changes. Prevent destructive edits of posted documents. When offline, show a clear message and pause cloud posting; never imply a bill was saved before server confirmation. Back up database and uploaded files together, protect access and perform one restore rehearsal into an isolated environment before real use.

Year-end review/period locking, automated retention, full accounting exports and automated backup dashboards are later scope. If period locking is absent, clearly state it is not implemented rather than showing a working-looking action.

## 13. Events, alerts and notifications

Required in-app outputs: notification bell/inbox, Today/Upcoming/Overdue tasks, source-linked dress/order warnings and per-recipient read status. Trigger on booking and source events; schedule pickup, return, payment, care, trial and delivery reminders. Include low-stock, supplier-due and owner review tasks where configured. Exact lead times are configurable proposed defaults.

Use a transactional event outbox and durable background scheduler that operates without an open browser. Deduplicate retries, supersede old jobs on rescheduling/cancellation, recheck current state before publishing, resolve the relevant task after completion and catch up missed checks after restart without flooding staff. Read/unread is separate from active/resolved. Snoozing never changes the order deadline. Protect recipients and deep links using source permissions.

See the complete developer specification for the event matrix, database records, worker health and acceptance criteria. Customer WhatsApp/SMS/email is later scope unless separately requested; the confirmed requirement is alerts inside the software.

## Pilot and later scope

| In the two-day pilot | After the pilot |
|---|---|
| Fixed roles, one branch, online operation | Granular permissions, multi-branch, offline sync |
| Product photo, variants, separate stock pools | Bulk migration, label printing, advanced catalogue |
| Per-piece purchase/rental finances, recovery and owner review queues | Predictive recommendations, automatic repricing, branch transfers |
| In-app alerts, durable scheduler, fixed configurable reminder rules | External WhatsApp/SMS/email and advanced rule builders |
| Sales, rentals and tailoring happy paths | Complex exchanges, automated fees and policy rules |
| Owner-controlled linked refunds/cancellations | Advanced approvals and accounting integrations |
| Printable A4 documents, CSV reports | Thermal printer SDK, native Excel, messaging integration |
| Core audit records, backup/restore rehearsal | Period close/lock, scheduled recovery automation |

If linked reversals or authorization are unfinished, restrict use to sample-data demonstration. Those safeguards cannot be traded away for a live launch deadline.
