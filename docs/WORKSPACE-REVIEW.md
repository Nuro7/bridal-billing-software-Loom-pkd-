# Boutique OS workflow and performance review

## Staff-facing changes

- Settings now opens on business configuration. Staff accounts, reminders, change history and diagnostics have their own navigation. Staff fields have persistent labels. The business editor stays mounted so switching sections preserves its draft. Staff, audit and diagnostics data load when requested.
- Notifications now distinguishes an unavailable alert list from an empty one and offers retry. Worker status distinguishes loading, unavailable and unhealthy. Reading and snoozing remain separate from completing work.
- Finance opens the fiscal year containing the selected date. February 2026 selects April 2025 through March 2026. The overview defers the ledger account directory until a ledger is opened.
- Shared currency and date displays reuse four formatters. Previously each rendered cell initialized its own formatter.
- Error responses now retain the mounted API route in diagnostic logs. The integration run produced a 400 for POST /api/sales/confirm where the earlier log only showed POST /confirm.

## Business and data checks

35 automated tests passed, including 28 PostgreSQL integration tests. These exercise source transactions, stock conflicts, customer and supplier allocations, refunds, tax snapshots, rental pickup and deposits, tailoring milestones, financial periods, trial balance, exports, roles and notification scheduling. The browser rental test completed reservation through receipt, with one rental counted, zero remaining due and zero deposit held. The staff browser suite passed 52 checks, including 20 CSV/XLSX downloads. See [the module and option matrix](STAFF-WORKFLOW-AUDIT.md) for earlier verified paths and outstanding gaps.

The notification tests changed booking dates, checked recipients and duplicate suppression, and verified overdue resolution after return. The UI reads API notifications. The SAMPLE flag describes seeded business data and document marking. The review used isolated fixtures and did not post to the working shop.

## Browser measurements

Milliseconds from starting a local full-page navigation until the first level-one heading was visible, one Chrome observation per viewport. Background requests and rendering can continue afterward. These figures are diagnostic samples, not before/after speedups or a performance guarantee.

| Page | 360 px | 768 px | 1440 px |
|---|---:|---:|---:|
| / | 888 | 850 | 883 |
| /products | 372 | 353 | 361 |
| /billing | 361 | 360 | 372 |
| /rentals | 354 | 357 | 358 |
| /customers | 362 | 351 | 360 |
| /custom-orders | 343 | 360 | 357 |
| /purchases | 353 | 356 | 347 |
| /expenses | 372 | 360 | 341 |
| /finance | 343 | 355 | 359 |
| /reports | 369 | 357 | 357 |
| /notifications | 391 | 357 | 364 |
| /settings | 361 | 357 | 361 |

No outer-page horizontal overflow or uncaught JavaScript error was observed in the 36 loads. Internal scrolling regions were allowed. Additional browser checks covered fiscal-year selection, staff field labels and a simulated notification API failure followed by successful retry.

## ERP comparisons and remaining limits

ERPNext's [General Ledger](https://docs.frappe.io/erpnext/general-ledger) uses account and period filters to trace postings. Boutique OS already supports trial-balance-to-ledger drill-down. This pass corrected the January–March fiscal-year shortcut. A balanced trial verifies arithmetic; account classification and year-end adjustments still need accounting review.

Odoo's [activities](https://www.odoo.com/documentation/20.0/applications/essentials/activities.html) connect dated tasks to source records. Boutique OS already uses this pattern for shop reminders. Staff now get an explicit recovery action when their task list cannot load.

The tests cover representative operations. Unmeasured areas include real touch and assistive-technology sessions, per-component React commit counts, large-shop data volumes, every API failure and tax permutation, and behaviour during process or network interruption at every write. The timing samples measure heading visibility only. The finance module's existing limitations include stock cost recognition, depreciation and period-end adjustments.
