# Build Boutique OS in Antigravity

## Open the handoff

1. Extract `Boutique-OS-Antigravity-Handoff.zip` into a project folder.
2. Open the extracted `Boutique-OS-Handoff` folder in Antigravity.
3. Paste the build prompt below into its agent chat.

The package contains all seven planning files from the screenshot, preserving their relative paths, plus this instruction file. It is a requirements handoff, not an already built application. Runtime dependencies and any required service credentials are set up during implementation.

## Ready-to-paste build prompt

Build the Boutique OS application in this workspace. Implement working code, not only another plan or static dashboard mockup.

First read these files:

1. `docs/COMPLETE-DEVELOPER-SPEC.md` - primary consolidated specification for all 13 modules.
2. `README.md` - project overview and intended organization.
3. `docs/MODULES.md` - detailed module workflows.
4. `docs/DATA-MODEL.md` - database records, balances and transaction boundaries.
5. `docs/DRESS-TRACKING.md` - individual physical-dress history, financial analysis and dashboard behavior.
6. `docs/TWO-DAY-BUILD.md` - implementation priority and acceptance scenarios.
7. `docs/CLIENT-REQUIREMENTS-REVIEW.md` - confirmed written requirements and source limitations.

Use the complete developer specification as the primary implementation scope. The written financial/dashboard/notification requirements are confirmed; do not block implementation waiting for the unverified voice-note transcripts or add requirements inferred from unreliable speech output.

Inspect any existing application before editing. If this folder contains only the handoff, scaffold one maintainable full-stack application and a relational database. Choose a suitable supported stack and state the choice briefly. Keep modules within one application, share validation and transaction services, and use migrations. Pin actual installed dependency versions in a lockfile. Never put secrets in source control.

Implement all 13 modules:

- M01: Authentication, fixed owner/counter/tailor roles and business settings.
- M02: Customer management, reusable customer selection, history and balances.
- M03: Product photos, styles/variants, service options and default prices.
- M04: Retail/material stock and uniquely identified physical rental dresses, including acquisition and care history.
- M05: Charges, payments, allocations, refundable deposits, invoices, refunds and saved-document printing/reprinting.
- M06: Retail billing, atomic stock deduction and linked inspected returns.
- M07: Rental availability, reservations, rescheduling, actual pickup/return, settlement, cleaning and per-piece usage logs.
- M08: Custom designs, per-order measurement snapshots, tailor stages, materials, trial/delivery dates and final payment.
- M09: Supplier invoices, stock receipts, actual purchase costs, supplier payments and explicit per-piece payment allocations.
- M10: Boutique expenses and reconciled acquisition/cleaning/repair cost allocations per dress, without duplicate expenses.
- M11: Owner dashboard, dress financial/detail pages, performance review queues, operational reports and exports.
- M12: Audit, linked corrections, protected files and backup/restore procedure.
- M13: In-app notification inbox/bell, source events, scheduled reminders, overdue tasks and a durable background worker.

The individual dress page is essential. Show its photograph/code, actual purchase cost, amount paid toward purchase, supplier due or explicitly unallocated status, rental rate history, times rented, fees charged, rental collections, customer due, deposit held separately, direct care costs, remaining cost recovery, current state, upcoming bookings and full activity log. Two physical dresses with the same design must have independent records.

Make the dashboard useful to the owner: source-linked totals, most-rented dresses, collections, outstanding payments, idle/low-usage review, cost-recovery review, care/readiness problems and upcoming movements. Display transparent calculation/date bases. Owner review actions must not automatically change prices or retire inventory.

Implement the exact money and usage rules from the specification. Separate supplier dues, customer dues and cost recovery. Count each actual handover once; do not count future reservations or double-count payments/events. Exclude refundable deposits, tax and future-booking advances from eligible rental collections for recovery. Unknown costs and unallocated supplier payments must never appear as verified zero values. Use integer minor units for money and fixed precision for quantities. Prevent overlapping rental bookings and negative stock under concurrent requests. Make posting actions retry-safe and enforce permissions server-side.

Notifications must work while no browser is open. Use a durable event outbox and scheduler/worker, with source state/revision checks, deduplication, reschedule/cancellation invalidation, bounded retries, catch-up behavior and visible worker health. Marking an alert read must not resolve the business task. Actual return resolves the return alert; a separate unpaid-balance task remains open. External WhatsApp/SMS/email is outside the initial scope.

Use simple, consistent boutique interfaces with clear next actions, useful empty/error/loading states, accessible forms, searchable tables and responsive layouts. Operational pages must save real records and refresh derived values. Seed clearly labelled sample data and provide sample staff accounts through the development setup. Do not display fabricated live metrics or working-looking buttons for unfinished features.

Implement module by module, starting with database/access, customers/catalogue, stock/piece costs, money/documents, retail, rentals, tailoring, purchases/expenses, dashboard and notifications. Build event foundations alongside source workflows. The two-day target is a priority timebox, not permission to omit required finances or replace background alerts with browser timers. Track remaining work explicitly if the whole scope cannot fit.

Run meaningful integration tests for the worked financial example, last-unit stock concurrency, overlapping rental reservations, duplicate-save protection, purchase/cost allocations, usage counts, refunds/deposits, prior advances, authorization and notification lifecycle/restarts. Run the application's build/type checks and fix failures. Verify the actual key UI flows where tooling permits. Do not claim checks were run if they were not.

Supply the working application, migrations, sample data, environment example without secrets, automated checks, local app/worker start commands and a concise setup guide. Provide a clear completion report stating implemented features, verified flows and any genuine remaining gaps. When a required external credential is unavailable, complete independent local work and document the exact missing setup; do not fake a successful connection. Do not deploy publicly without separate authorization.

Start implementing now and continue through working code and verification.
