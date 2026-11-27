# GymOS API & App Route Inventory

**Generated Snapshot Counts (from repository scripts):**
- **Total API Routes Tracked (`docs/API_ROUTE_AUDIT.md`):** `191` route modules
- **Total OpenAPI Paths (`openapi/openapi.json`):** `213` paths
- **OpenAPI Freshness & Route Audit Checks:** Passed (`npm run openapi:check`, `npm run audit:api-routes:check`)
- **D4 Mutating Write-Gate Coverage (`scripts/audit-d4-write-gates.mjs`):** 100% coverage across mutating endpoints and Server Actions

## 1. Public SaaS & Authentication Routes (`ApiAuthClass.PUBLIC`)

| Route | Purpose | Auth / Rate Limit |
|---|---|---|
| `/` | GymOS SaaS Homepage (CTAs adapt to auth session) | Public |
| `/features` | Platform capabilities & multi-tenant overview | Public |
| `/pricing` | Live DB commercial plans (`starter-monthly`, `growth-monthly`, `pro-monthly`; excludes `trial-pro-48h`) | Public |
| `/contact` | Support contact & billing console guidance | Public |
| `/privacy`, `/terms` | GymOS legal policies | Public |
| `/login`, `/signup`, `/onboarding`, `/forgot-password`, `/reset-password` | Credentials, Google/GitHub OAuth, Turnstile + Terms-gated signup & recovery | Public + Rate Limit |
| `/g/[slug]`, `/book/[slug]`, `/widget/book/[slug]` | Tenant slug workspace & public booking endpoints | Public / Auth-Aware |

## 2. Owner SaaS Billing & Support APIs (`/api/saas/*`)

| Endpoint | Methods | Policy Category | Handler Location |
|---|---|---|---|
| `/api/saas/plans` | `GET` | `READ_ONLY` | `src/app/api/saas/plans/route.ts` |
| `/api/saas/subscription` | `GET`, `POST` | `READ_ONLY` / `BILLING` | `src/domains/platform/saas/handlers.ts` |
| `/api/saas/orders` | `POST` | `BILLING` | `src/app/api/saas/orders/route.ts` |
| `/api/saas/payments` | `GET`, `POST` | `READ_ONLY` / `PAYMENT_SUBMISSION` | `src/domains/platform/saas/handlers.ts` |
| `/api/saas/payments/proof` | `POST` | `PAYMENT_SUBMISSION` | `src/domains/platform/saas/handlers.ts` (4 MB limit, magic-byte validated) |
| `/api/saas/support` | `GET`, `POST` | `READ_ONLY` / `SUPPORT` | `src/domains/platform/saas/handlers.ts` |

## 3. Platform Super Admin APIs (`/api/platform/*`)

All `/api/platform/*` routes require active DB-verified `User.isSuperAdmin === true && User.isActive === true` via `requireSuperAdminApi()` and delegate to `src/domains/platform/super-admin/handlers.ts`:

- `GET /api/platform/overview` — Global workspace, trial, active subscription, pending payment, open support ticket, and error counts.
- `GET /api/platform/gyms` — Account & branch directory across tenants.
- `GET /api/platform/owners` — Workspace owners & memberships directory.
- `GET /api/platform/subscriptions`, `POST /api/platform/subscriptions` — Subscription ledger + trial extension & workspace suspension/reactivation (audited).
- `GET /api/platform/plans`, `POST /api/platform/plans` — Commercial `SaasPlan` creation/updates (blocks `trial-pro-48h` conversion).
- `GET /api/platform/payments` — Pending/verified/rejected UPI queue + signed proof access metadata.
- `POST /api/platform/payments/[id]/verify` — Atomic approval/rejection with self-approval prevention and `AuditLog`.
- `GET /api/platform/support`, `PATCH /api/platform/support` — Platform support ticket queue & resolution workflow.
- `GET /api/platform/audit-logs` — Immutable platform governance trail.

- `GET /api/gyms`, `POST /api/gyms` — List workspace locations (`READ_ONLY`) or add branch location (`GYM_OPERATIONAL_WRITE`, account `OWNER`/`ADMIN` only, atomic `maxLocations` enforcement, no Super Admin bypass).

## 4. Unified Cron Endpoint

- `GET /api/cron/unified` (`CRON_BEARER` auth via `Authorization: Bearer <CRON_SECRET>`) executes `UNIFIED_CRON_TASKS`, starting with `runSaasLifecycleSyncTask()` (`src/lib/saas/lifecycle-cron.ts`) followed by member status, overdue, operating hours, admin tasks, daily overdue report, and DB backup tasks (`maxDuration = 300`, requiring Vercel Fluid Compute enabled on Hobby; supports 15-minute stale-lock recovery, `CRON_SOFT_BUDGET_MS`, and `?task=<name>` resumption).
- Legacy `/api/inngest` and standalone `/api/cron/*` endpoints return `410` (`SERVICE_DISABLED` / deprecated; `db-backup` capped at `maxDuration = 60`).
- `GET /api/validate` (`src/app/api/validate/route.ts`) reads local workspace source files and is intended for local development diagnostics only, not serverless Vercel production checks.

> Full per-endpoint inventory is generated and verified in `docs/API_ROUTE_AUDIT.md` and `openapi/openapi.json`.
