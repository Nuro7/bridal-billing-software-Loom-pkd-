# Per-dress history and dashboard

## Client requirement and interpretation

Confirmed from the user's client updates: each dress needs its own usage log and financial analysis, accessible from the dashboard. This includes acquisition cost, purchase amount paid, agreed rental charges, collections, customer balance due and performance/recovery information. In-app notifications must cover bookings and deadlines. These are core pilot scope.

The latest clarification establishes that the owner wants evidence to decide which dresses need commercial attention. Include most-rented, idle/low-usage, cost-recovery and operational review queues with transparent criteria. Proposed actions are owner decisions (promote, display differently, reprice or retire), not automatic stock transfers or predictions. The [complete developer specification](COMPLETE-DEVELOPER-SPEC.md) consolidates this scope.

## Identity and navigation

Track the physical dress by a unique piece code, such as RL-R01. Two identical lehengas must have separate logs. The product/style page can aggregate them, with a drill-down to each piece. Rental counts must never be maintained as an editable number on the product form.

Navigation: `Dashboard -> Dress overview / Most rented / Upcoming pickups -> select dress -> Dress detail -> linked booking or receipt`.

## Dress detail

Header: image, name, style code, physical piece code, size/colour, current maintenance/possession status and next valid action.

Summary: acquisition cost, amount paid toward purchase, supplier balance or unallocated status, lifetime/period times rented, current default rental rate, actual historical rental charges, collected fees, customer fee balance due, direct care cost, remaining cost-recovery target, last pickup/return and next reservation. Display held deposits and future advances separately. Values show their date range and calculation basis. Owner-only purchase/cost fields must remain permission protected.

Tabs or sections:

| Section | Information |
|---|---|
| Rental history | Booking number, customer, scheduled/actual pickup and return, fee, fee collected/due, condition, booking state |
| Upcoming bookings | Customer, pickup/return, blocked-until including cleaning buffer, advance, balance, readiness warning |
| Activity log | Registered, reserved, rescheduled, cancelled, handed over, returned, inspected, sent to cleaning/repair, made available, retired |
| Condition and care | Pickup/return photos, accessory checklist, damage notes, cleaning/repair start and completion, responsible staff |
| Financial breakdown | Rental fees, approved extra charges, payments, refunds and separate deposit receipt/deduction/refund history |
| Purchase & costs | Supplier invoice/opening source, acquisition allocation, purchase payments/due, cleaning/repair expense allocations |
| Alerts and review | Current deadline/readiness/payment alerts, review reason, owner decision, follow-up date |

Every activity has a timestamp, staff actor, source booking/care reference and note where relevant. Customer details and financial views follow staff permissions. Tailors do not gain access to all rental/customer finances through this new screen.

## Dashboard arrangement

```text
Home                                               Date range: This month

[Available now] [Currently out] [Pickups today] [Returns due / overdue]

Most rented dresses                       Upcoming dress movements
Photo | Piece | Times rented | Fee billed  Pickup / return | Customer | Piece
RL-R01 | 8 | ...                           ...
[View all]                                [View bookings]

Dress overview
Photo | Piece | Cost | Times rented | Collected | Customer due | Recovery remaining
... click any row to open the complete dress log ...

Needs attention
Overdue return | Cleaning not finished before next pickup | Repair / missing item
Cost not recovered | Low usage / idle | Customer balance due | Owner review task
```

Use a filterable table first. An elaborate chart is unnecessary for the pilot. Most-rented rankings provide a count, a selected period and an optional style/piece grouping. A tie is not evidence that one dress is more popular. Do not label rental frequency as profit or future demand.

## Counting and money rules

1. A rental use is counted once when an actual handover is confirmed. A booking alone is a reservation, not a rental use. Cancelled-before-handover bookings do not count.
2. Returning, settling, reprinting, retrying, collecting another payment or changing cleaning status never increments the count. An extension on the same booking remains one use.
3. Lifetime count includes returned and settled rentals as well as rentals currently out. Current booking status alone is insufficient; retain actual pickup/handover history.
4. A period's rental count uses actual pickup time in the boutique timezone, with a start-inclusive/end-exclusive filter. Use count of distinct booking IDs with valid actual handovers. Scheduled pickups belong in a separate upcoming metric.
5. Returning across a month boundary must not change the month of the original rental use. Fee billed, fee collected and refunds have separately labelled date bases and can legitimately differ.
6. Fee billed uses net posted rental fee charges/credits assigned to that piece; fee collected uses net allocated fee payments/refunds. Approved damage/late charges have a separate subtotal. Refundable deposits are excluded from both fee totals.
7. Available now is derived from no current possession, no current buffered reservation conflict and maintenance eligibility. Out, cleaning and repair are operational states; a future booking must not falsely show the dress as currently out.
8. A dress with no rentals is shown as zero with no fabricated history. Imported prior usage must be explicitly labelled and backed by imported history; do not silently invent past bookings or merge unverified counts into verified rental counts.
9. Purchase price, actual allocated purchase payment, supplier due, customer rental due and remaining cost recovery are separate values. An invoice-level payment covering several items must not be guessed as a per-piece payment. Display unallocated/unknown where appropriate.
10. Cost recovery basis = known allocated acquisition cost + known direct care costs. Recovery collections = net rental fee receipts/refunds for actual handovers/performed uses, excluding tax, deposits and future-booking advances. Remaining recovery = max(basis - eligible collections, 0). Unknown costs require an incomplete-data warning, not a zero-cost assumption. This is an operational metric, not net accounting profit. Exact definitions and a worked example are in the complete developer specification.

## Data additions and service behavior

- Add `rental_piece_events` with piece_id, booking_id (nullable for care), event_type, occurred_at, actor_id, note and optional condition/photo references. A unique booking+handover event prevents duplicate usage records.
- Keep `actual_pickup_at` and `actual_return_at` on bookings. Post the handover event and actual pickup timestamp in the pickup transaction; post return and care events atomically with the corresponding actions.
- Add `piece_care_records`: piece, cleaning/repair type, start, expected completion, actual completion, state and notes. Link direct costs through reconciled expense allocations; per-dress care cost and acquisition recovery are now required by the clarified scope.
- Add acquisition allocations, per-piece purchase payment allocations, direct expense allocations and owner review tasks. Never post a duplicate boutique expense to populate a dress's cost page.
- Append corrections with reason and authorization. Never erase handover history to make a financial refund change the dress's usage count. A mistaken handover needs an explicit reversal that derived counts understand.
- Read services: `dressHistory(pieceId, filters)`, `dressSummary(pieceId, filters)`, `dressFinancials(pieceId, filters)`, `dressPerformance(filters)`, `mostRented(filters, grouping)`, `upcomingMovements(filters)` and `dressAttention(filters)`.
- Query the source records; do not manually increment dashboard counters. Index rental piece + actual pickup, piece + scheduled date range, and event piece + occurred_at. Avoid joining several one-to-many payment/event tables before aggregating; that can multiply rental counts and money.
- Refresh/invalidate dress summaries and dashboard data after booking, pickup, return, cancellation, payment and care actions. Failed writes must not appear as successful log entries.

## Acceptance checks

| Scenario | Expected |
|---|---|
| Two identical dresses RL-R01 and RL-R02 | Independent usage logs and counts |
| RL-R01 has 3 actual handovers and 2 future reservations | Times rented 3; upcoming bookings 2 |
| Retry pickup, print receipt and collect balance | Count stays 3 |
| Complete return and cleaning | Count stays 3; operational state changes correctly |
| Cancel one future reservation | Count stays 3; upcoming becomes 1 |
| Extend current rental | One usage; updated blocked interval checked for conflicts |
| Filter one month; pickup in previous month, return this month | Not counted as a new use this month |
| Apply a fee refund after real use | Net collected changes; physical usage remains recorded |
| Multiple receipts, photos and activity events on one booking | Count is still one; totals do not multiply |
| No rental history | Zero usage and empty history |
| Overdue dress has an upcoming reservation | Attention warning and blocked unsafe handover |
| Acquisition 12,000; direct care 1,500; eligible rental collections 13,000 | Recovery basis 13,500; remaining recovery 500; customer dues and supplier dues separate |
| Future advance 1,000 plus deposit held 2,000 | Separate amounts; neither reduces eligible cost recovery |
| Multi-item purchase with payment not allocated by piece | Purchase-paid/due for the piece marked unallocated; invoice-level totals available |
| One cleaning expense split among several dresses | Expense counted once globally; each piece receives only its recorded share |

## Two-day priority

Build the log and cost records with inventory/purchases/rentals; add the in-app event scheduler and inbox with source status changes. Day 2 targets a simple dress-finance page, dashboard table and essential due/overdue alerts. Defer decorative charts, predictive recommendations, native Excel and external customer messaging first. The expanded scope may require more than two eight-hour days; core financial/notification behavior must not be faked to meet a date.
