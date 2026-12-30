# Boutique OS — Architecture & Module Structure

This document summarizes the recommended tech stack, monorepo layout, module boundaries (M01–M13), and critical PostgreSQL invariants derived from `docs/COMPLETE-DEVELOPER-SPEC.md`.

## 1. Recommended Tech Stack

| Layer | Choice | Why it fits Boutique OS |
|---|---|---|
| **Database** | **PostgreSQL 17** | Native `tstzrange` + `btree_gist` exclusion constraint prevents overlapping rental bookings atomically. `SELECT ... FOR UPDATE` prevents overselling the last stock unit. `FOR UPDATE SKIP LOCKED` powers the durable notification worker with **no Redis needed**. `BIGINT` stores paise exactly; `NUMERIC(14,4)` handles decimal fabric metres. |
| **Language** | **TypeScript** (strict mode) | Shared types, enums, and paise/interval math across API, background worker, and React UI eliminate currency/status drift. |
| **Backend Framework** | **Express 5** (or Fastify) | Single modular monolith: familiar, minimal boilerplate, clean RBAC middleware + Zod validation + service layer. No microservices needed for a single boutique. |
| **Database Access** | **Drizzle ORM** (recommended) or `pg` | First-class SQL control for PostgreSQL `tstzrange`, `FOR UPDATE`, `SKIP LOCKED`, and aggregate-before-join financial queries without fighting an ORM. |
| **Frontend** | **React 19 + Vite + TypeScript** | Staff-only internal operations app does not need Next.js SSR/SEO. Vite SPA + TanStack Query + TanStack Table + Tailwind CSS + React Router is fast, simple, and pairs cleanly with Express + a separate worker. |
| **Background Worker (M13)** | **Node worker process** (`apps/api/src/worker.ts`) | Runs the same compiled modules and services while no browser is open. Polls `event_outbox`, `scheduled_notifications`, and overdue reconciliations, logging health to `scheduler_runs`. |
| **Auth & Sessions** | **Server-side DB sessions** (`httpOnly` cookies) | Uses `sessions` table in PostgreSQL + Argon2id password hashes + server-enforced `owner` / `counter` / `tailor` role checks on every route and notification deep link. |
| **File Storage** | **Private `StorageAdapter`** | Local disk outside public root for pilot; S3-compatible / Cloudflare R2 for cloud. Every image/proof download passes through an authorized API endpoint. |
| **Documents & Printing** | **Immutable JSON snapshots + A4 `@media print`** | Saves invoice/receipt snapshots first; reprinting loads by `document_id` and never mutates stock or money. |
| **Testing** | **Vitest + real PostgreSQL 17** | Concurrency tests (overlapping rentals, last-unit sale, retry idempotency, worker restarts) must run against real PostgreSQL, not mocks. |

> **Alternative considered:** Fastify (slightly faster and built-in JSON schema validation/encapsulation) is an equally good drop-in replacement for Express 5 if preferred. NestJS is heavier than needed for a single-boutique pilot.

## 2. Repository Layout (Modular Monolith)

```text
bridal billing software/
├── apps/
│   ├── api/                        # Backend API + durable background worker
│   │   └── src/
│   │       ├── server.ts           # Express HTTP entrypoint
│   │       ├── worker.ts           # M13 background scheduler entrypoint
│   │       ├── shared/             # db, auth, http, money, storage, audit, outbox, errors
│   │       └── modules/
│   │           ├── m01-access-settings/
│   │           ├── m02-customers/
│   │           ├── m03-catalogue/
│   │           ├── m04-inventory/
│   │           ├── m05-money-documents/
│   │           ├── m06-sales/
│   │           ├── m07-rentals/
│   │           ├── m08-custom-orders/
│   │           ├── m09-purchasing/
│   │           ├── m10-expenses-costs/
│   │           ├── m11-reporting/
│   │           ├── m12-audit/
│   │           └── m13-notifications/
│   └── web/                        # React + Vite SPA
│       └── src/
│           ├── components/         # ui, pickers (customer/item/payment), print, layout
│           ├── routes/             # 11 nav screens + /dresses/:pieceId detail page
│           ├── lib/                # api client, auth context, formatters, query client
│           └── features/           # Feature slices matching navigation & modules
├── packages/
│   └── shared/                     # Shared enums, paise math, recovery & interval helpers
├── database/
│   ├── migrations/                 # Sequential PostgreSQL SQL migrations
│   └── seed/                       # Clearly labelled sample-mode seed data
├── tests/
│   └── integration/                # Real-DB tests for all 14 spec acceptance criteria
├── docs/                           # Original handoff & consolidated developer spec
├── docker-compose.yml              # Local PostgreSQL 17 container (optional if installed locally)
├── .env.example                    # Safe env template (no secrets)
└── ARCHITECTURE.md
```

## 3. Navigation to Module Mapping

| Sidebar item | Route | Primary modules |
|---|---|---|
| Home | `/` | M11, M13 |
| Products & stock | `/products` | M03, M04 |
| Dress detail | `/dresses/:pieceId` | M04, M07, M09, M10, M11, M13 |
| New bill | `/billing` | M05, M06 |
| Rentals | `/rentals` | M05, M07 |
| Custom orders | `/custom-orders` | M05, M08 |
| Customers | `/customers` | M02, M05 |
| Purchases | `/purchases` | M04, M05, M09 |
| Expenses | `/expenses` | M05, M10 |
| Reports | `/reports` | M11 |
| Notifications | `/notifications` | M13 |
| Settings | `/settings` | M01, M12 |

## 4. Non-Negotiable Data & Financial Rules

1. **Money & quantities:** `BIGINT` paise for INR, `NUMERIC(14,4)` for decimal stock/material units.
2. **Idempotency:** Every mutating financial/stock endpoint accepts an `Idempotency-Key` stored in `action_requests` with a request fingerprint.
3. **Rental concurrency:** Enforced in PostgreSQL via `EXCLUDE USING gist (piece_id WITH =, tstzrange(scheduled_pickup_at, blocked_until_at, '[)') WITH &&)`.
4. **Usage counting:** `times_rented` is derived from distinct `rental_piece_events` with `event_type = 'handover'` (unique partial index per `rental_id`). Future reservations and cancellations never count.
5. **Separate money buckets:** Supplier due, customer due, deposit held, future-booking advances, and cost recovery remain strictly distinct. Unknown acquisition costs return `null` (never `0`), and unallocated invoice-level supplier payments are labelled `unallocated`.
6. **Aggregate before join:** Dashboard/dress queries aggregate bookings, charges/payments, and costs in separate CTEs before joining to prevent row multiplication.
7. **Server-side RBAC:** Counter and tailor API responses strip owner-only acquisition cost, supplier due, and cost-recovery fields — never rely on hiding UI columns.
8. **Durable alerts:** Business transactions write to `event_outbox` inside the same DB transaction. The worker validates current source state & `schedule_revision` before firing reminders, collapses missed approaching alerts after downtime, and exposes worker health to the owner.

## 5. Build Order

1. Foundation (M01 auth/settings + M12 audit + M13 outbox tables + DB migration runner + seed)
2. Customers & Catalogue (M02 + M03)
3. Inventory, physical dresses & opening stock (M04)
4. Shared money, deposits, immutable documents & idempotency (M05)
5. Retail sales & inspected returns (M06)
6. Rentals, overlap locking, pickup/return/care & dress event log (M07)
7. Custom tailoring, measurement snapshots, stages & material issues (M08)
8. Suppliers, purchases, per-piece payment allocations & expenses/cost allocations (M09 + M10)
9. Owner dashboard, dress financial analysis, review queues & CSV exports (M11)
10. Durable background worker, inbox, overdue/readiness reconciliation & health view (M13)
11. Real-DB integration tests, backup/restore rehearsal & UI flow verification
