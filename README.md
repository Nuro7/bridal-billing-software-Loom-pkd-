# Boutique OS — Bridal Billing, Rentals & Custom Tailoring

Single-boutique modular monolith built with **PostgreSQL 17**, **Express 5 + TypeScript + Drizzle ORM**, **React 19 + Vite + Tailwind CSS**, and a durable **M13 Node background worker**.

The project has been reviewed and repaired against the boutique billing handoff. See [REVIEW-RESULTS.md](REVIEW-RESULTS.md) for the implemented changes, verification and pilot boundaries. The `docs/` handoff files describe the requirements; they are not completion certificates.

## Start on this Windows computer

Double-click **START-BOUTIQUE.cmd**. On first use the launcher creates a dedicated local sample database and `.env`, installs locked dependencies, builds the application, runs migrations/sample setup, and starts the API and notification worker in hidden background processes. It then opens **http://localhost:4000**. The built frontend is served by the API, so a separate Vite process is unnecessary for this mode.

Requirements: Node 22 or newer, pnpm 10, and PostgreSQL 17. These were available on the review computer. Set `PG_BIN` if PostgreSQL is installed elsewhere. The dedicated cluster binds only to `127.0.0.1:16437` and is stored under `.runtime/postgres`; it does not replace a PostgreSQL service on port 5432. Its trust authentication is for this loopback-only local sample setup.

The launcher preserves an existing `.env` and custom database configuration. Existing staff/data are not reseeded or cleared. To stop the two application processes:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/Stop-Boutique.ps1
```

The database is deliberately left running. Do not delete `.runtime/postgres`: it contains the boutique data for this local setup. Logs and application process IDs are in `.runtime/`.

## Verify the application

```powershell
pnpm typecheck
pnpm build
pnpm test
pnpm db:verify-recovery
```

Tests load the root `.env`. Integration checks run only with `TEST_DATABASE_URL` identifying a dedicated database ending in `_test`; they never fall back to the working database. The launcher creates this separate local test database. Recovery verification restores to a newly generated temporary test database and compares database balances and protected files. See [RECOVERY.md](RECOVERY.md).

`scripts/browser-smoke.cjs` is an optional browser verification helper. It requires Playwright and Chrome, uses `BOUTIQUE_TEST_URL` (review default `http://localhost:4400`), and creates explicitly named browser-check sample records. Run it against a sample environment only.

## Alternative: manual development setup

1. **For a custom database, copy the environment template** (the Windows launcher generates its own configuration when `.env` is absent; never commit `.env`):
   ```powershell
   Copy-Item .env.example .env
   ```
   Update `DATABASE_URL` in `.env` to match your PostgreSQL 17 instance (or run `docker compose up -d postgres`).

2. **Install dependencies:**
   ```powershell
   pnpm install
   ```

3. **Run database migration & sample seed:**
   ```powershell
   pnpm db:migrate
   pnpm db:seed
   ```

4. **Start all 3 processes in separate terminals:**
   ```powershell
   pnpm dev:api      # http://localhost:4000
   pnpm dev:worker   # M13 background notification scheduler
   pnpm dev:web      # http://localhost:5173
   ```

## Sample Pilot Accounts (Development Seed Only)

| Role | Email | Default Password |
|---|---|---|
| Owner | `owner@boutique.local` | `Owner@1234` |
| Counter | `counter@boutique.local` | `Counter@1234` |
| Tailor | `tailor@boutique.local` | `Tailor@1234` |

*(Override via `SEED_OWNER_PASSWORD`, `SEED_COUNTER_PASSWORD`, `SEED_TAILOR_PASSWORD`.)*

## Scripts

- `pnpm typecheck` — TypeScript check across `@boutique/shared`, `@boutique/api`, and `@boutique/web`
- `pnpm build` — Compile shared package, API/worker, and Vite production bundle
- `pnpm test` — Run Vitest suite
- `pnpm test:integration` — Run the dedicated real-PostgreSQL workflow suite
- `pnpm db:verify-recovery` — Verify a database/private-file backup and isolated restoration
- `pnpm db:migrate` — Apply SQL migrations in `database/migrations/`
- `pnpm db:seed` — Seed sample data (`sample_mode = true`), including worked dress `RL-R01`

## Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) — Stack choices, module layout, and financial invariants
- [docs/COMPLETE-DEVELOPER-SPEC.md](./docs/COMPLETE-DEVELOPER-SPEC.md) — Consolidated 13-module developer specification
- [database/migrations/0001_initial_schema.sql](./database/migrations/0001_initial_schema.sql) — PostgreSQL 17 schema
