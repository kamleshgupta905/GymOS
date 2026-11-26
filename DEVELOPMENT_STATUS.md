# GymOS Development Status

**Last Updated:** 2026-11-26  
**Current Phase:** Phase A & Phase B Complete & Verified on Live PostgreSQL 16 (CI Run `45753237573`) — **Ready for Phase C (Complete Multi-Tenant Security)**  
**Production Changes:** None (no production database configured, no production migrations, no live deployment, `ENABLE_PUBLIC_SIGNUP="false"`, `ENABLE_PUBLIC_DEMO="false"`, zero paid infrastructure activated).

---

## Phase Progress Tracker

| Phase | Name | Status | Verification Evidence |
|---|---|---|---|
| **Phase 1** | Foundation & Zero-Paid-Infra Audit | **DONE** | Private GitHub repo initialized |
| **Phase 2** | Additive Multi-Tenant DB Foundation | **DONE** | Live PostgreSQL 16 CI Run `45753237573` (`5/5` jobs passed) |
| **Phase A** | Initial Git & Private GitHub Repo | **DONE** | `kamleshgupta905/GymOS` (private), root commit `9b22493`, pushed `main` (`1e04729`) |
| **Phase B** | CI & PostgreSQL 16 Validation | **DONE** | Run `45753237573` (`Prisma migrate check`, `Payment integration tests`, `Playwright smoke`, `API route audit freshness`, `Lint, typecheck, build` — all `success`) |
| **Phase C** | Complete Multi-Tenant Security | **PENDING (Next)** | `49` baseline unscoped Prisma reads (`audit:tenant-scope`), payment delete scoping, `mustChangePassword`, DB login rate limit, demo/signup gates, cross-tenant tests |
| **Phase D–M** | SaaS Plans, Onboarding, Demo, UPI Billing, Dashboards, FCM, Storage, Staging, Prod Launch | **PENDING** | Blocked until Phase C security gate passes |

---

## GitHub Actions & PostgreSQL 16 Execution Status (`Run 45753237573` on `1e04729`)

- **Repository:** `https://github.com/kamleshgupta905/GymOS` (`isPrivate: true`, default branch `main`).
- **GitHub Actions Executed?** **YES — ALL `5/5` CI JOBS PASSED** against live `postgres:16` (`ubuntu-24.04` for DB/E2E runners with `postgresql-client-16` matching server v16).
  1. **`Prisma migrate check` (`139685720180` — `success`):**
     - Applied all 6 pre-Phase-2 migrations in order via `psql` + `prisma migrate resolve --applied`, seeded legacy customer fixture (`Account`, `Gym`, `User`, `AccountMembership`, `Plan`, `Member`, `Membership`, `Payment`, `StaffNotification`), captured snapshot, and created a `pg_dump` v16 custom archive.
     - Ran `npx prisma migrate deploy` (all 3 `20261126*` Phase 2 migrations applied cleanly) and `npm run db:seed:gymos` (`3 SaaS plans and 21 RBAC permissions`).
     - `verify-legacy-data-preservation.mjs verify-post` confirmed `100%` row count/relationship preservation and backfills (`ACTIVE` legacy accounts, `slug`, `externalCode`, `StaffNotification.accountId` + `pushStatus: SKIPPED`).
     - `npm run db:seed-demo-gym` seeded demo tenant + 5 plans.
     - `npm run db:validate:phase2` passed **all** live PostgreSQL 16 assertions (`SaasUpiPayment` `VERIFIED`/`REJECTED` CHECKs, `SaasBillingAuthError` rejecting owner self-approval, atomic concurrency race via `verifySaasUpiPaymentByActor`, `_gym_requires_account_check` blocking `MATCH SIMPLE` bypass, 48h DB clock CHECK & audited extension, and concurrent `RateLimitBucket` + cleanup).
     - `pg_restore` into `gymos_phase2_rollback_verify` restored exact pre-migration snapshot row counts.
     - Fresh CI DB (`gymkhana_ci`) also ran `npx prisma migrate deploy`, `npx prisma validate`, `npm run db:seed:gymos`, and `npm run db:validate:phase2`.
  2. **`Payment integration tests` (`139685720117` — `success`):** `3` suites, `27/27` tests passed against real `postgres:16` (`payment-edge-cases.test.ts`, `payment-workflows-integration.test.ts`, `payment-dedupe-clustering.test.ts`) + `tsc --noEmit` + `next build`.
  3. **`Playwright smoke` (`139685719931` — `success`):** `10/10` Chromium E2E tests passed against migrated + seeded PostgreSQL 16.
  4. **`API route audit freshness` (`139685720179` — `success`):** `170` routes verified, grandfather shrink & route line-limit gates passed.
  5. **`Lint, typecheck, build` (`139685720186` — `success`):** ESLint (`0` errors), Zod gate, P0 tenant scope gate, OpenAPI check (`192` paths), `28/28` unit test suites (`226/226` tests).
- **Bugs Discovered & Fixed During Phase B Validation:**
  - `src/domains/kernel/business-rules.ts` (`getMembershipDuration`): `"30 days"` matched `.includes("3")` (`90` days) and `"Half-Yearly"` matched `.includes("YEAR")` (`365` days) before `"HALF"` (`180` days). Fixed explicit day parsing (`\b(\d+)\s*days?\b`) and checked `HALF` before `YEAR`.
  - `scripts/run-phase2-local-pg.{sh,ps1}`: Recorded pre-Phase-2 migrations with `prisma migrate resolve --applied` before legacy `pg_dump`, moved `db:seed-demo-gym` post-migration, and eliminated `pipefail` `SIGPIPE` on `pg_restore --list | head -n 20`.
  - `.github/workflows/ci.yml`: Pinned `ubuntu-24.04` + `postgresql-client-16` for `prisma-migrate` & `e2e-smoke` compatibility and added `db:seed-demo-gym` in `payment-integration`.
  - Payment & E2E tests (`payment-dedupe-clustering.test.ts`, `payment-edge-cases.test.ts`, `payment-workflows-integration.test.ts`, `e2e/login.spec.ts`, `e2e/dashboard.spec.ts`): Replaced stale April 2026 hardcoded dates with `todayIST()` offsets, aligned with `PAYMENT_RULES` (`₹2`, `3` days), and updated E2E branding assertions to `GymOS`.
- **Service Authorization Note (`src/lib/saas/verify-upi-payment.ts`):**
  - Enforces active `User.isSuperAdmin === true`, atomically claims `PENDING` via `updateMany`, creates `ACTIVE` `SaasSubscription`, updates `Account.status = 'ACTIVE'`, and writes `AuditLog` inside a single `prisma.$transaction`.
  - Covered by offline tests + live PostgreSQL 16 (`db:validate:phase2`), but has **no HTTP API route yet** (Phase G) and needs renewal superseding of prior `ACTIVE` subscriptions in Phase G.

---

## Offline Verification Results (Actual Exit Codes)

| Command | Exit Code | Actual Result |
|---|---|---|
| `npx prisma validate` | `0` | `The schema at prisma\schema.prisma is valid 🚀` (with placeholder `DATABASE_URL` & `DIRECT_DATABASE_URL`) |
| `npm run typecheck` | `0` | **0 errors** |
| `npm run lint` | `0` | **0 errors, 9 warnings** (pre-existing `react-hooks/exhaustive-deps`) |
| `npm run test:ci` | `0` | **28 suites passed, 28 total · 226 tests passed, 226 total** (mocked DB) |
| `npm run audit:mutating-zod` | `0` | `All mutating routes use Zod or domain handlers.` |
| `npm run audit:tenant-scope:p0` | `0` | Passed P0 gate (`49` potential unscoped Prisma reads remain for Phase C) |
| `npm run openapi:check` | `0` | `OpenAPI spec is up to date.` (192 paths) |
| `npm run audit:api-routes:check` | `0` | Passed (`0`, 170 routes) |
| `npm run build` | `0` | Next.js 16.1.6 (Turbopack) production build succeeded (176 static pages) |

---

## Pre-GitHub Workspace & Security Audit (2026-11-26)

- **Git Initialization & Private Repo:** Local repo initialized on `main`, initial `967`-file pre-commit audit removed `2` broken `.cursor/skills` stubs, root commit `9b22493` created, and private GitHub repo `https://github.com/kamleshgupta905/GymOS` pushed (`1e04729`).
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

## Next Approved Step: Phase C — Complete Multi-Tenant Security

1. Audit and remediate all `49` baseline potential unscoped Prisma reads and cross-tenant write/delete paths (priority: `src/lib/services/payment.service.ts` unscoped delete/lookup, `src/lib/member-protection.ts`, `src/lib/services/membership.service.ts`, `src/lib/services/status-updater.service.ts`, `src/lib/account-scope.ts`).
2. Enforce `mustChangePassword`, wire login/signup rate limiting to PostgreSQL `RateLimitBucket`, enforce server-side signup/demo gating and Super Admin role separation, support account-level users with `gymId: null`, and add automated Gym A vs Gym B cross-tenant isolation tests.
