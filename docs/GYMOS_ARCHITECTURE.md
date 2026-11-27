# GymOS System Architecture

## 1. High-Level Deployment & Runtime Topology

- **Application Tier:** Next.js 16.1.6 App Router targeted at Vercel Hobby (`bom1` region, non-commercial private staging only; `vercel.json` single daily cron `/api/cron/unified` at `0 0 * * *`, complying with Hobby's once-daily cron frequency limit).
  - **Function Duration & Fluid Compute:** `/api/cron/unified` declares `maxDuration = 300`, which requires Vercel Fluid Compute enabled on Hobby (otherwise Hobby enforces a `60s` ceiling). It includes `JobExecution` 15-minute stale-lock auto-recovery, configurable `CRON_SOFT_BUDGET_MS`, and `?task=<name>` single-task resumption. Deprecated `/api/cron/db-backup` (`410`) and `/api/payments/fix-missing-memberships` (with `45s` idempotent batch budget) declare `maxDuration = 60` on their route modules.
  - **Serverless Payload Limits:** Strictly below Vercel's `4.5 MB` body cap for active upload routes (`member_photo`: `512 KB`, `gym_logo`: `2 MB`, `saas_upi_proof`: `4 MB` via `VERCEL_SAFE_UPI_PROOF_MAX_BYTES`). Note: `tenant_document` in `src/lib/storage/types.ts` specifies `5 MB` and currently has no upload route; any future implementation must upload directly from client to Supabase Storage via signed upload URLs so files bypass Vercel's `4.5 MB` serverless body limit.
  - **Stateless Runtime:** No Docker, no WebSocket servers (MCP uses stateless `WebStandardStreamableHTTPServerTransport`), and no persistent local filesystem writes (`/api/inngest` returns `410 SERVICE_DISABLED`; `/api/validate` reads local repo files and is dev-only).
- **Database Tier:** PostgreSQL 16 on Supabase Free (`ap-south-1`, `500 MB` DB, `1 GB` storage, `5 GB` egress, 7-day inactivity pause, no automated backups), accessed via `:6543` transaction pooler (`DATABASE_URL`, normalized with `pgbouncer=true&connection_limit=10` in `src/lib/prisma-env.ts`) and `:5432` direct/session URL (`DIRECT_DATABASE_URL`) for Prisma Migrate CLI operations.
- **Object Storage Tier:** Private Supabase Storage bucket (`gymos-private`) accessed strictly server-side through `SupabasePrivateStorageAdapter` (`src/lib/storage/private-storage.ts`) and tenant key validation (`accounts/<accountId>/...` in `src/lib/storage/object-keys.ts`). Files are surfaced only via short-lived signed URLs from `/api/storage/signed-url`.
- **Auth & Bot Protection:** Auth.js v5 (`src/lib/auth.ts`, edge session taxonomy in `src/lib/security/api-auth-classes.ts`), bcrypt password hashing, Google/GitHub OAuth with `/onboarding` slug flow, and Cloudflare Turnstile widget + server verification on owner signup.

## 2. Multi-Tenant Data & Security Boundaries

1. **Account & Gym Scoping:** Every workspace owns an `Account` (`id` UUID), one or more `Gym` rows (`accountId`), and `AccountMembership` links assigning `OWNER | ADMIN | MANAGER | RECEPTIONIST | TRAINER | STAFF`.
2. **D4 Authoritative Entitlement Layer (`src/lib/saas/entitlements.ts`):**
   - Queries `Account` alongside PostgreSQL `NOW()` (`SELECT ... NOW() AS "dbNow" FROM "Account"`).
   - Derives `AccountEntitlementSnapshot.state`: `ACTIVE_TRIAL`, `ACTIVE_SUBSCRIPTION`, `LEGACY_ACTIVE_UNMANAGED`, `TRIAL_EXPIRED`, `SUBSCRIPTION_EXPIRED`, `SUSPENDED`, or `DEMO_READ_ONLY`.
   - Enforces policy across 7 operation categories (`src/lib/saas/policy.ts`): `READ_ONLY`, `AUTH`, `BILLING`, `PAYMENT_SUBMISSION`, `SUPPORT` remain accessible when expired/suspended; `MEMBER_WRITE`, `FINANCE_WRITE`, `WORKSPACE_ADMIN_WRITE` fail closed with HTTP `402`.
3. **Database-Level Partial Unique Guards (`prisma/migrations/20261126000400_gymos_saas_lifecycle_guards/migration.sql`):**
   - `SaasSubscription_one_active_per_account_idx`: guarantees at most one `ACTIVE` subscription per `accountId` even under concurrent verification transactions.
   - `SaasSubscription_one_trial_per_account_idx`: guarantees at most one `TRIAL` subscription per `accountId`.
   - `StaffNotification_dedupeKey_key`: guarantees at-most-once delivery of lifecycle notifications across concurrent or repeated cron executions.

## 3. SaaS Billing & Super Admin Verification Flow

1. Owner opens `/dashboard/billing` (`OwnerBillingConsole`), chooses a commercial plan (`POST /api/saas/subscription`), and generates an order (`POST /api/saas/orders`).
2. `createSaasUpiOrder` builds a `upi://pay?...` deep link with server-resolved INR amount and an HMAC-SHA256 signed token (`QR_SECRET`), plus an inline SVG QR (`src/lib/saas/upi-qr.ts`). If `SAAS_UPI_VPA` or `SAAS_UPI_PAYEE_NAME` is unset, it returns `configured: false` safely without generating fake QR payloads.
3. Owner optionally uploads proof (`<= 4 MB` via `POST /api/saas/payments/proof`, enforced against `VERCEL_SAFE_UPI_PROOF_MAX_BYTES`) into private storage and submits UTR (`POST /api/saas/payments`).
4. Platform Super Admin reviews pending payments on `/super-admin` and calls `POST /api/platform/payments/[id]/verify` (`verifySaasUpiPaymentByActor`). Inside a transaction, existing `TRIAL`/`ACTIVE`/`PENDING_VERIFICATION` rows are cancelled, one `ACTIVE` subscription is activated (carrying forward unused paid days on same-plan renewals), `Account.status` moves to `ACTIVE`, `AuditLog` records the actor/decision, and `SUBSCRIPTION_VERIFIED` or `SUBSCRIPTION_REJECTED` notification is queued.
