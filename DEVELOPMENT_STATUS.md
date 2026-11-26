# GymOS Development Status

**Last Updated:** 2026-11-26  
**Current Phase:** Phase 2 Prepared & Offline-Verified — **Real PostgreSQL 16 Validation PENDING**  
**Production Changes:** None (no production migrations, no deployment, `ENABLE_PUBLIC_SIGNUP="false"`, `ENABLE_PUBLIC_DEMO="false"`).

---

## GitHub Actions & PostgreSQL 16 Execution Status

- **GitHub Actions Executed?** **NO — Pending.** This workspace has no initialized `.git` repository or GitHub remote yet, and no local PostgreSQL 16 / Docker / staging DB is running on this host.
- **CI Workflow Review (`.github/workflows/ci.yml`):**
  - **Triggers:** `push` and `pull_request` on `[main, develop]`, plus `workflow_dispatch` for manual runs.
  - **`prisma-migrate` Job Service & Health Check:** `postgres:16` with `pg_isready -U postgres` health check (`10s` interval, `5s` timeout, `5` retries) and `DATABASE_URL` / `DIRECT_DATABASE_URL` pointing to `postgresql://postgres:postgres@localhost:5432/gymkhana_ci`.
  - **Hardened Pipeline Steps in `prisma-migrate`:**
    1. Installs `postgresql-client` for `pg_dump` / `pg_restore`.
    2. Runs `scripts/run-phase2-local-pg.sh` on disposable DBs: applies pre-Phase-2 baseline migrations -> seeds legacy customer fixture (`verify-legacy-data-preservation.mjs seed-legacy`) -> captures pre-migration counts/relationships (`snapshot`) -> takes `pg_dump` backup -> applies all 3 Phase 2 migrations via `npx prisma migrate deploy` -> runs `npm run db:seed:gymos` -> verifies exact post-migration counts, zero orphan FKs, and backfills (`verify-post`) -> runs `npm run db:validate:phase2` -> tests `pg_restore` into `gymos_phase2_rollback_verify` (`verify-rollback`).
    3. Also validates `npx prisma migrate deploy`, `npx prisma validate`, `npm run db:seed:gymos`, and `npm run db:validate:phase2` on `gymkhana_ci`.
- **Service Authorization Verification (`src/lib/saas/verify-upi-payment.ts`):**
  - `verifySaasUpiPaymentByActor` enforces active `User.isSuperAdmin === true` before atomic `PENDING -> VERIFIED/REJECTED` transitions, subscription activation, and `AuditLog` creation.
  - Tested offline in `src/lib/__tests__/saas-upi-verification-auth.test.ts` and wired into `scripts/validate-phase2-postgres.ts` for live Postgres 16 verification.

---

## Offline Verification Results (Actual Exit Codes)

| Command | Exit Code | Actual Result |
|---|---|---|
| `npx prisma validate` | `0` | `The schema at prisma\schema.prisma is valid 🚀` (with placeholder `DATABASE_URL` & `DIRECT_DATABASE_URL`) |
| `npm run typecheck` | `0` | **0 errors** |
| `npm run lint` | `0` | **0 errors, 9 warnings** (pre-existing `react-hooks/exhaustive-deps`) |
| `npm run test:ci` | `0` | **28 suites passed, 28 total · 225 tests passed, 225 total** (mocked DB) |
| `npm run audit:mutating-zod` | `0` | `All mutating routes use Zod or domain handlers.` |
| `npm run audit:tenant-scope:p0` | `0` | Passed P0 gate (`49` potential unscoped Prisma reads remain for Phase 3) |
| `npm run openapi:check` | `0` | `OpenAPI spec is up to date.` (192 paths) |
| `npm run audit:api-routes:check` | `0` | Regenerated UTC date to `2026-11-26` on first run (`1`), then passed (`0`, 170 routes) |
| `npm run build` | `0` | Next.js 16.1.6 (Turbopack) production build succeeded (176 static pages) |

---

## Pre-GitHub Workspace & Security Audit (2026-11-26)

- **Git Status:** No `.git` repository or GitHub remote exists in this workspace yet; no files committed or pushed.
- **`.gitignore` Hardened:** Added exclusions for nested `backups/`, `*.dump`, `*.sql.gz`, `*.bak`, `*.backup`, `*.sqlite`, `*.sqlite3`, `*.db`, `*.tar.gz`, `*.zip`, `*.key`, `*.p12`, `*.pfx`, `*service-account*.json`, `*firebase-adminsdk*.json`, `*.credentials.json`, and `*.env.mcp.local` while keeping `.env.example` and `.env.mcp.example` tracked.
- **Secret & Credential Scan:** Zero `.env` / `.env.local` / `.env.production` / private keys / service-account JSONs / production Postgres URLs found in the workspace. Only local/placeholder connection strings (`localhost:5432`) and example templates exist (`.env.example`, `.env.mcp.example`, `packages/cli/lib/env.mjs`, `jest.setup.js`, `prisma/ENV.md`, `scripts/run-phase2-local-pg.{ps1,sh}`).
- **`verifySaasUpiPaymentByActor` & Route Integration:**
  - Enforces active `User.isSuperAdmin === true`, atomically claims `status = 'PENDING'` via `updateMany`, creates `ACTIVE` `SaasSubscription`, updates `Account.status = 'ACTIVE'`, and writes `AuditLog` inside a single `prisma.$transaction`.
  - **API route gap (expected for Phase 2):** Currently invoked only by `src/lib/__tests__/saas-upi-verification-auth.test.ts` and `scripts/validate-phase2-postgres.ts`; no HTTP route handler calls it yet (Super Admin UI/API routes belong to later phases).
  - **Phase 5 note:** On renewal, creating a new `ACTIVE` `SaasSubscription` does not yet mark prior `ACTIVE` subscriptions superseded.
- **Migration Hardening Applied:**
  - `20261126000100`: `Account_trial_min_48h_check` now requires `trialStartedAt` and `trialExpiresAt` to be both `NULL` or both `NOT NULL` (>= 48h, with `trialExtendedById` required if extended beyond 48h).
  - `20261126000200`: Added `DROP CONSTRAINT IF EXISTS` before `ADD CONSTRAINT`s and added `SaasUpiPayment_rejected_requires_reason` (`CHECK` requiring `verifiedAt`, `verifiedByUserId`, and non-empty `rejectionReason` when `status = 'REJECTED'`).
  - `20261126000300`: Added `DROP CONSTRAINT IF EXISTS` on `FcmDeviceToken` and added `CHECK ("gymId" IS NULL OR "accountId" IS NOT NULL)` (`*_gym_requires_account_check`) on `PasswordResetToken`, `FcmDeviceToken`, and `StaffNotification` to prevent PostgreSQL `MATCH SIMPLE` composite-FK bypass.
- **Noticeable CI Caveat:** `scripts/generate-api-route-audit.mjs` stamps `**Generated:** YYYY-MM-DD` (UTC date), so `npm run audit:api-routes:check` can fail on a new UTC day unless regenerated before commit. `.github/workflows/ci.yml` also runs `e2e-smoke` and `payment-integration`; `.github/workflows/deploy-production.yml` is strictly `workflow_dispatch` with manual `YES` confirmation.

---

## Pending Before Phase 3 Sign-Off

1. Obtain user approval to initialize Git (`git init -b main`), create the private GitHub repository, push the first commit, and watch `.github/workflows/ci.yml` (`prisma-migrate` on `postgres:16`) pass — or run `scripts/run-phase2-local-pg.ps1` locally with Docker/Postgres 16.
2. Phase 3 security remediation (`49` potential unscoped Prisma reads, `mustChangePassword` enforcement, DB-backed login rate limiting, RBAC, and server-side trial/demo guards) remains untouched and pending approval.
