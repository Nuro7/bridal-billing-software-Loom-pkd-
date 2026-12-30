# Boutique OS code review and implementation results

## What the review found

The supplied project contained a real API, schema and React application, but its integration-test directory was a written test plan. The sample seed failed on a PostgreSQL text/integer operation. Rental/custom numbering consulted documents rather than their own records, so subsequent bookings reused identifiers. Several screens submitted zero balance payments; tailoring dates/assignment and supplier/dress allocations were not usable through the UI. The worker covered only a subset of promised events, ignored configured lead times, and did not process the scheduled-job table. Deposit deductions and retail refund allocations did not reconcile consistently across reports.

## Implemented repairs and completions

| Module | Implemented behavior |
|---|---|
| M01 | Existing login/roles retained; editable boutique, tax, sample, discount, cleaning-buffer settings and staff creation; source permissions and query-cache clearing on account changes |
| M02 | Customer search/create, source-linked rental/custom/payment/deposit history, outstanding collection and saved receipts |
| M03 | Product/variant catalogue retained; photographs, service/price editing, tailoring material creation and photo-content validation |
| M04 | Separate retail/material/rental stock, opening material receipts, individual dress acquisition/care history; rental purchase receipts do not increase retail stock |
| M05 | Shared settlement views, source payments including tax, retry-safe financial actions scoped to actor, immutable saved documents/customer snapshots and refunds |
| M06 | Multi-item billing, configured inclusive/exclusive tax, partial-sale due dates, saved printing/reprinting, inspected bounded returns with correctly allocated refunds |
| M07 | Availability, reservations, balance collection at pickup, inspection photographs, saved receipts, returns, damage/deposit settlement, bounded cancellation, date changes/extensions, care and explicit retirement |
| M08 | Per-order measurements/reference photos, tailor assignment, trial/delivery dates, production/trial notes, material consumption, approved final-price adjustments, delivery collection and cancellation |
| M09 | Supplier invoice receiving into the selected stock pool, individual rental pieces/costs, later supplier payments and explicit invoice-matching per-piece payment allocations |
| M10 | Paid expenses/proofs, retry-safe per-dress cost allocations, linked expense/cost reversals without duplicate expenses |
| M11 | Per-dress purchase/rental/recovery analysis, dashboard search/review lists, period usage/collections, source-linked alerts/reviews and date-filtered operational CSV registers |
| M12 | Audited corrections, protected file access, owner change-history view and executable database/private-file restore rehearsal |
| M13 | Durable outbox/scheduled jobs, configurable in-app reminders, current-state/revision checks, retry savepoints, deduplication, catch-up, payment/care/trial/delivery/readiness/refund alerts, assigned-tailor recipients and worker health |

The Windows launcher builds and serves the frontend with the API and starts the real worker separately. Database migrations are additive; the existing initial schema was not destructively replaced.

## Verification

- TypeScript checks and production build executed successfully during review.
- 26 automated checks passed: 5 domain tests and 21 real PostgreSQL integration tests.
- Integration coverage includes the exact dress-cost example, independent pieces, concurrent booking/last-unit stock, idempotency, pickup collection, deposit deductions, bounded refunds/cancellation, retail returns, tailoring advances/final values, tax, purchase/cost allocations, notification lifecycle, source permissions and protected files.
- An actual PostgreSQL dump/restore rehearsal compared 8 core table counts, monetary balances and 2 protected files. The working database was not overwritten.
- Headless Chrome opened all 10 main operational screens, then completed a real reservation -> pickup/balance collection -> return -> damage/deposit deduction/refund -> saved receipts -> dress reconciliation flow. It verified one actual use, zero customer due, zero held deposit, no browser/API-500 errors and no outer mobile page overflow. Desktop/mobile screenshots and a saved-receipt PDF were inspected. The date/table controls were adjusted for mobile after inspection.

## Pilot boundaries

This is a single-boutique online/local pilot. Offline synchronization, multiple branches, external WhatsApp/SMS/email, predictive pricing, native Excel, Tally/direct filing and financial-year locking remain outside the agreed initial pilot. Register views cap results at 1,000 rows and disclose the cap; use narrower dates for complete pilot exports. Basic owner review queues support decisions and do not automatically change prices or dispose of dresses.

Use sample data for staff training and configure the boutique's actual identity, approved tax/policies, real staff credentials and backup arrangements before real transactions. The local restore command is a verified rehearsal tool, not an off-device scheduled backup service. No public deployment was performed.

## Design and finance update

Implemented PDF-inspired burgundy navigation and ivory surfaces, searchable navigation, mobile drawer, route loading/error states, on-demand entry forms, catalogue tabs, task-first dashboard and report views. Main JavaScript bundle reduced from approximately 889 kB to 333 kB before compression.

Added balanced source-linked finance ledgers, opening/running/closing balances, customer/supplier filtering, monthly/calendar-year/April-financial-year/custom reports, deposit liabilities, deferred service billing, owner opening/transfer journals, trial balance and CSV/genuine XLSX exports. Browser checks covered six desktop and four mobile screens without captured page errors or outer overflow; the trial balance balanced. Four workbook types parsed successfully with openpyxl. All 26 regression tests passed.

Contribution excludes COGS, depreciation and accountant adjustments. Cash balances require opening entries and reconciliation. This is operational reporting, not statutory accounting certification. The local sample database now uses port 16437 because Windows rejected the earlier port after restart.

## Staff workflow corrections

See docs/STAFF-WORKFLOW-AUDIT.md for confirmed causes, staff-facing changes, the feature-and-option test matrix, evidence and limitations. This pass separates invoice credits from cash refunds, adds explicit measurement-unit and inspection choices, fixes ledger movement labels and export units/business dates, and improves reservation visibility, source references, modal behavior and mobile cards. Regression suite: 33 tests. Browser checks run only against isolated localhost:4400; no test transactions are posted to the working sample database.
