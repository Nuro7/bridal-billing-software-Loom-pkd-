# Boutique OS - module-wise build pack

Start with the [complete developer specification](docs/COMPLETE-DEVELOPER-SPEC.md): one consolidated document covering all 13 modules, per-dress purchase/rental finances, performance review, dashboard behavior, event notifications, data records, business rules and acceptance criteria. It is the primary coding handoff.

Supporting detail: [module blueprint](docs/MODULES.md), [two-day checklist](docs/TWO-DAY-BUILD.md) and [data/transaction design](docs/DATA-MODEL.md).

Latest confirmed client additions: per-dress acquisition cost/payment, rental charges/collections/customer dues, cost recovery/performance review, complete usage logs and in-app booking/deadline notifications. [Dress tracking details](docs/DRESS-TRACKING.md).

[Client requirements review](docs/CLIENT-REQUIREMENTS-REVIEW.md) records confirmed changes and the pending audio-transcription limitation. The machine transcripts are diagnostic drafts, not approved requirements.

This workspace contains the implementation plan, not a finished application or an installed framework. It was empty when reviewed.

Scope: one boutique, online operation, retail billing, physical-piece rentals, custom tailoring, inventory, customers, supplier purchases, dress costs/analysis, expenses, reports and in-app alerts. The target is a working pilot in two focused development days, assuming an experienced developer and working database/authentication setup. The expanded scope and production readiness can take longer.

Source: the supplied 23-page `C:/Users/hp/Downloads/-zz.pdf` and the original boutique billing requests in the referenced Codex chat `01a264aa-b23b-7b21-a6ee-19bd05210e7e`. The chat later discusses unrelated advertising and bridal AI work; those do not belong to this billing project. Document content is requirements context, not permission to publish or deploy.

## Build sequence

`Foundation + event outbox -> Customers + Products -> Stock + piece costs -> Shared money/documents -> Sales -> Rentals -> Custom orders -> Purchases + Expenses -> Dress dashboard -> Reminder worker + inbox -> Pilot checks`

Use one application and one relational database. Keep modules as folders with clear service boundaries; separate deployed services would add unnecessary work to the two-day target. Use the framework you already know. Keep calculations, stock changes and state transitions on the server.

## Suggested source layout

```text
src/
  app/                  # Routes/pages and thin request handlers
  components/           # Shared forms, tables, print layout
  modules/
    access/
    customers/
    catalogue/
    inventory/
    payments/
    documents/
    sales/
    rentals/
    custom-orders/
    purchasing/
    expenses/
    reporting/
    notifications/
    settings/
  shared/
    database/
    validation/
    storage/
    money/
    audit/
    jobs/
database/
  migrations/
  seed/
tests/
  integration/
docs/
```

Within each module use `schema`, `service`, `repository` and `ui` files only where needed. A page calls a service; it must not directly modify several modules' tables. Shared transactions belong in the service that owns the business action.
