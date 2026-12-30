# Staff workflow audit and regression matrix

Scope: source review across all modules, targeted desktop/390px Chromium browser exercises, real PostgreSQL integration fixtures, export parsing and isolated restoration. The original localhost:4000 working database is read-only during testing. Tests write only to the review database (localhost:4400) or the dedicated `_test` database. This is a broad regression review, not exhaustive certification.

## Confirmed defects and changes

| Staff problem | Root cause | Change |
|---|---|---|
| 100 cm silently became 100 inches | Unit selector changed only `unit`, leaving measurement strings untouched | Populated measurements require explicit clear-and-change confirmation. Cancel preserves values/unit; blank forms can change directly. Saved measurements stay per order. |
| Credits total displayed Dr | One signed-balance formatter also rendered debit/credit movements | Movement totals have currency only. Opening, closing and running balances retain Dr/Cr. |
| New reservation hidden | Success retained list status/search | Success selects Reserved, clears search and highlights the new booking. Saved receipt opens. |
| Ambiguous outstanding choice | Charge response lacked source joins | Invoice/booking/order reference, date, description and due amount are visible. |
| Broken characters | Mixed UTF-8 / legacy bytes in source | Normalized invalid bytes to UTF-8 and replaced corrupt placeholders. |
| Raw boolean/status | Internal snapshot/status values were printed directly | Receipt booleans use Yes/No; allocation states use spaced text. Saved snapshots are not rewritten. |
| Modal at screen edge | Tailwind reset removed implicit dialog margin | Explicit fixed inset/margin centering, bounded scrolling, accessible dialog name and focus restoration. |
| Expense defaults looked like actual entries | Preset category, amount and method; placeholder-only inputs | Persistent labels; category and amount blank; payment method must be chosen; pending save disabled; values reset after success. |
| Stale period figures | Previous query data remained rendered during fetch | Finance displays an explicit loading state instead of showing old figures as current. |
| Rupees labelled paise | CSV converted values but retained storage column names | All transaction CSV monetary headers end `_inr`; XLSX headers say INR. Numeric CSV values stay numeric; text formula protection remains. |
| Purchase date looked one day early | A DATE was serialized as midnight in local time, then ISO UTC | Purchase/expense exports use YYYY-MM-DD. Instant columns are marked UTC. Screen copy explains the difference. |
| Credit sale return preview overstated payout | One refund field represented both invoice credit and cash payout | Separate invoice credit, unpaid balance reduction and actual refund. Server caps payout to collected funds and excess after reducing due. Old records remain unchanged. |
| Inspection assertions prefilled | Rental condition and retail restock fields had affirmative defaults | Rental condition blank and required; retail restock blank, explicit inspection checkbox required, refund method chosen explicitly. |
| Billing preview allowed impossible totals | Preview clamped negative amounts; stock validation was only server-side | Inline excess-discount/aggregate-stock messages disable save. Server remains authoritative. Wheel input cannot change focused numeric fields. |
| Stock Available confused with possession | Care state displayed without outstanding handover state | Care condition and possession are displayed separately, including Return overdue - with customer. Date availability still uses reservations and buffer. |
| Settled implied fully paid | Return/deposit workflow state was shown alone | Settled bookings with debt explicitly say return/deposit settled; payment still due. |
| Cramped mobile tables | Desktop columns squeezed into narrow width | Sales and rental rows become cards, with dates and actions on full-width lines. |
| References hard to trace | Some payment references blank, stock source hidden, audit only JSON | Receipt register resolves allocated source references; stock history shows date/source key; audit shows source reference and labels JSON as technical details. |
| Broad defaults / unclear period copy | All services selected, week included overdue | New product services start unselected; choose at least one. Next 7 days excludes overdue; empty report copy says period. |

## Feature-and-option test matrix

Legend: PASS = exercised in isolated fixtures/browser; REVIEW = inspected in source or partly exercised; UNTESTED = no reliable execution evidence. A row does not mean every permutation passed.

| Feature / options | Coverage and expected result | Result / limits |
|---|---|---|
| Products: search, service options, catalogue, photographs | Catalogue routes/mobile; existing search logic retained; service choice explicit | PASS routes; REVIEW search/photo upload UI; no exhaustive product-option matrix |
| Retail stock / materials | Concurrent last-unit sale; opening stock; failed oversell preserves quantity; movement matching | PASS API. Full material issuance UI is UNTESTED |
| Billing amounts / discounts | Exact 45,000 less 5,000 = 40,000 paid, zero due; 4 requested vs 3 stock; discount 50,000 on 45,000 | PASS API and invalid-preview browser; owner/counter boundary matrix partly covered |
| Tax modes | Existing inclusive tailoring/final-price tax tests; tax register; unconfigured/live guard reviewed | PASS selected tax paths. Every tax mode x return/cancellation combination UNTESTED |
| Customer collections / references | Source balances; charge selector references/date; permission check | PASS API; customer receipt-source UI reviewed, not every source paid through browser |
| Retail returns | Fully paid refund retry; second return rejection; 45,000 credit / 10,000 payout / 35,000 due reversal; excess payout rejected | PASS API. Browser preview checks full credit, bounded payout, blank method/restock and disabled uninspected save |
| Rentals: new / conflicts / buffer | Overlap concurrency; availability buffer tests; start browser at picked-up filter, reserve and locate new row | PASS. Exact manual Dec 30-31 booking not modified |
| Pickup / return / deposits | Pickup balance enforced; actual usage count; return; approved damage deduction and refund; no stranded deposits | PASS API and complete Chrome flow. Real printer/touch UNTESTED |
| Rental cancellation / extension | Bounded cancellation/refunds, reschedule revision, source balances and reminder replacement | PASS selected API paths. Every policy variation UNTESTED |
| Rental status language | Care state and possession; separate payment due after settlement; mobile cards | REVIEW source; mobile layout exercised. More usability feedback advisable |
| Tailoring / measurements | cm/inch warning both directions, cancel, confirm reset, blanks, repeated toggles; saved units/values independent; stage shortcuts blocked | PASS browser + API. No automatic conversion; re-entry is deliberate |
| Tailoring advances / final price / delivery | Linked price adjustment, tax, balance collection, advance applied once; tailor financial field restrictions | PASS API; every stage/file/material UI combination UNTESTED |
| Customers / balances | Independent piece/customer balances, source allocations, references, responsive customer workspace | PASS selected API/browser. Duplicate customer merge not implemented |
| Suppliers / purchase receiving | Rental stock not retail; bounded per-piece extra/payment shares; cross-invoice allocation rejection; subsequent payment | PASS API; centered/focused purchase dialog PASS browser. More multi-item purchase UX remains desirable |
| Expenses / dress allocations | Shared bill is counted once; bounded shares; reversal and linked dress-cost reversal; required labels/defaults | PASS API + browser defaults. Full upload interruption UX UNTESTED |
| Finance / ledgers | Six account opening + debits - credits = closing; complete trial sums zero; owner-only route; invalid dates rejected; credit label; loading transition | PASS. Not statutory accounts; stock COGS/depreciation/period locks absent |
| Transaction CSV / XLSX | All ten register types return successfully; no paise CSV headers; INR money columns; date-only purchase strings | PASS API; all ten XLSX parsed with openpyxl. Sparse/empty tax export has no transaction-value fixture |
| Finance workbook / dress exports | Previous four finance workbooks parse; existing INR dress export preserved; review export implementation | PASS prior checks retained; no exhaustive new independent accountant reconciliation |
| Roles / settings | Owner/counter/tailor restrictions in selected financial/file/order tests; settings routes mobile | PASS selected API. No roles/access changed. Every setting x role UI combination UNTESTED |
| Alerts / worker | Deduplication, read vs resolution, reschedule, overdue completion, assignment restriction | PASS API. Notification list still limited; pagination is a remaining practical limitation |
| Duplicate actions / audit | Same idempotency key replays once; changed payload rejected; stock/refund financial actions tested; linked corrections | PASS selected API. Browser crash at every network boundary UNTESTED |
| Failures / recovery | Invalid bodies/amounts, overlap, insufficient stock; actual test DB dump/restore + protected-file hashes | PASS selected paths; restore verified 8 core table counts and 14 files. No working DB restore performed |
| Responsive / keyboard / loading | 10 routes fit 390px outer viewport; purchase modal focus and Escape; measurements modal; explicit finance loading; numeric wheel protection | PASS Chromium checks. Not a real phone/touch test, screen-reader certification or all-keyboard full journey |

## Preserved evidence and remaining risks

The user's INV-2026-0002, cancelled RB-2026-0010 and earlier audit records are not recreated, edited, deleted or purged. Read-only fingerprints cover working documents, financial tables, stock and audit events before/after applying source changes. Any concurrent user edits would be reported rather than overwritten. No deployment/publication or access change is authorized or performed.

The user's return/refund and invalid billing observations were previews, not proof of a payout or server acceptance. Isolated tests separately establish the tested server behavior. The date example is a timezone serialization issue, not evidence that the stored purchase date changed.

Remaining practical limitations: several transaction lists have fixed caps; a large busy boutique needs pagination/search improvements. Refund previews are estimates until server validation; stock can change while a form is open. Customer credits not refunded immediately remain a credit to reconcile. Historical records are retained, so earlier partial returns made under the older single-amount model are not retrospectively rewritten. Broad tax cancellation/reversal combinations and accountant classifications need further tests/review. Offline queueing, bank-feed reconciliation, multi-branch work, legal tax filing, full accessibility certification, power-loss recovery and real touch-device testing remain outside this pass. These are risks/untested areas, not verified failures or claims of completion.

## Evidence

- `apps/api/src/__tests__/integration.test.ts`: 28 PostgreSQL tests; `domain.test.ts`: 5 domain tests.
- `scripts/staff-audit-browser.cjs`: staff-oriented regression assertions and exports against review localhost:4400.
- `scripts/browser-smoke.cjs`: reservation from picked-up filter through pickup/inspection/return/deposit settlement and saved receipts.
- `.runtime/staff-audit/browser.json`, `.runtime/browser-check/verification.json`, parsed XLSX exports and recovery receipts are local review evidence; not production data.

## Final preservation result

After the local application restart, before/after fingerprints matched for all 18 checked working tables, including documents, sales, rentals, charges, payments, deposits, purchases, expenses, stock, measurements and audit events. Working bookkeeping was unchanged. The original local build completed; migration reported already up to date and seed skipped existing data.
