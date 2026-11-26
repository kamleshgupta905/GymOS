# GymOS Modifications Notice (Apache-2.0 §4(b))

GymOS is derived from **Fitness360 (`gymkhana-fitness-360/gymkhana`)** under the Apache License, Version 2.0 (`LICENSE` and `NOTICE` preserved).

## Phase 1 Changes

- **Branding:** Updated `src/lib/site-config.ts`, `.env.example`, `src/app/login/page.tsx`, `src/app/signup/page.tsx`, `src/app/forgot-password/page.tsx`, and `src/components/app-sidebar.tsx` from Fitness360/Gymkhana to **GymOS** with `ENABLE_PUBLIC_SIGNUP="false"` and `ENABLE_PUBLIC_DEMO="false"` until Phase 3 security gates pass.
- **Zero-Paid-Infrastructure Dependency Cleanup:**
  - Removed `@browserbasehq/sdk`, `inngest`, `@upstash/redis`, `@upstash/ratelimit`, `@ai-sdk/anthropic`, `@ai-sdk/openai`, and `ai` from `package.json`.
  - Replaced `src/lib/middleware/edge-rate-limit-upstash.ts` with `src/lib/middleware/pg-rate-limit.ts` (PostgreSQL atomic rate limiter + fail-safe in-memory fallback).
  - Disabled WhatsApp (`src/lib/whatsapp.ts`, `src/lib/whatsapp/meta-cloud.ts`), outbound Email (`src/lib/email/send.ts`), Inngest endpoint (`src/domains/platform/jobs/inngest-serve.ts`), and paid LLM inference (`src/lib/inference/*`, `src/lib/assistant/llm.ts`).
- **Email-Free Password Recovery:**
  - Updated `src/domains/identity/handlers/password-reset.ts` and added `src/app/api/auth/admin-recovery/route.ts` for audited, password-exposure-free administrative recovery tokens (15-minute single-use SHA-256 hashes).
- **CI/CD & Documentation:**
  - Disabled automatic production deploys in `.github/workflows/deploy-production.yml` (`workflow_dispatch` manual gate only).
  - Added `docs/DATABASE_AND_STORAGE.md` and `DEVELOPMENT_STATUS.md`.

## Phase 2, Phase A & Phase B Changes

- **Schema & Migrations:** Added `20261126000100_gymos_tenancy_trials_rbac`, `20261126000200_gymos_saas_billing_support`, and `20261126000300_gymos_security_recovery_notifications` plus `prisma/seed-gymos.ts`, `scripts/validate-phase2-postgres.ts`, `scripts/verify-legacy-data-preservation.mjs`, and `src/lib/saas/verify-upi-payment.ts` (validated end-to-end against PostgreSQL 16 in CI run `45753237573`).
- **Duration Rule Fix:** Fixed `getMembershipDuration` in `src/domains/kernel/business-rules.ts` to parse explicit `"N days"` before matching `"HALF"`/`"YEAR"`/`"QUARTER"` so `"30 days"` resolves to `30` (not `90`) and `"Half-Yearly"` resolves to `180` (not `365`).
- **CI & Validation Fixes:** Pinned `ubuntu-24.04` with `postgresql-client-16` in `.github/workflows/ci.yml`, fixed pre-Phase-2 baselining and `pg_restore --list` `SIGPIPE` handling in `scripts/run-phase2-local-pg.{sh,ps1}`, added demo gym seeding to `payment-integration`, and aligned stale payment integration and Playwright E2E assertions with current `PAYMENT_RULES` and `GymOS` branding.

## Phase C Security Hardening Changes

- **Tenant Isolation Fixes:** Scoped `payment.service.ts` (`deleteDuplicatePayment`, `createPayment`), `membership.service.ts` (`hasActiveMembership`, `getCurrentMembership`, `shouldExtendMembership`, `createOrExtendMembership`), `status-updater.service.ts` (`updateMemberStatusIfExpired`, `getMemberWithCurrentStatus`, `updateAllExpiredMemberStatuses`), `member-protection.ts` (`getNextMemberId`, `getNextSequentialMemberId`, `getProtectedMemberStats`), `admission.service.ts`, and `domains/payments/handlers/update-payment.ts` strictly by `gymId`.
- **`mustChangePassword` & Password Change Flow:** Added `src/app/api/auth/change-password/route.ts`, `src/domains/identity/handlers/change-password.ts`, `src/app/change-password/page.tsx`, and enforced redirect/`403 PASSWORD_CHANGE_REQUIRED` in `src/middleware.ts`, `src/lib/api-handler.ts`, `src/domains/tenancy/gym-context.ts`, and `src/lib/rbac/route-guard.ts`.
- **PostgreSQL Login Rate Limiting & Auth Security:** Connected `src/lib/auth-security.ts` and `/api/member/otp/{send,verify}` to durable `RateLimitBucket` tracking in PostgreSQL; allowed active `isSuperAdmin` credential login in `src/lib/auth.ts`; hardened `src/lib/member-session.ts` and `src/lib/security/public-api-key.ts`.
- **RBAC, Account-Level (`gymId: null`), Super Admin & Gate Hardening:** Mapped all `AccountMemberRole` values (`OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `TRAINER`, `STAFF`) in `src/lib/rbac/account-roles.ts`, enforced `AccountMembership.gymId` vs `gymId: null` in `src/lib/account-scope.ts` & `src/lib/gym-scope.ts`, removed dev auto-demo fallback unless `isPublicDemoEnabled()` is explicitly enabled, hardened `list-users.ts`, `user-crud.ts`, `password-reset.ts`, `/api/analytics/*`, `/api/trainers/*`, `/api/members/*`, `/api/workouts`, `/api/diet-assignments/[id]/compliance`, `/api/payments*`, and `/api/attendance`.
- **Security Verification & Audit Docs:** Added `src/lib/__tests__/phase3-multi-tenant-security.test.ts`, `scripts/validate-phase3-security-pg.ts` (`db:validate:phase3` wired into `.github/workflows/ci.yml`), and `docs/PHASE_C_SECURITY_AUDIT.md`.

## Phase D1, D2 & D3 Changes

- **Phase D1 (Turnstile, Signup & 48h Trial Provisioning):** Added `src/lib/security/turnstile.ts`, `src/lib/tenancy/slug-validation.ts`, `src/lib/auth/provision-owner.ts`, `src/domains/identity/handlers/signup.ts`, `src/app/signup/page.tsx`, and PG-clock `trial-pro-48h` (48-hour, ₹0, up to 5 locations, unlimited members, excluded from public catalog) validation.
- **Phase D2 (Private Tenant Storage — Local Uncommitted Baseline):** Added `src/lib/storage/*`, `src/app/api/gym/logo/route.ts`, `src/app/api/storage/signed-url/route.ts`, conditional concurrency-safe DB updates for member photos and gym logos, and cross-account `saas_upi_proof` OWNER/SuperAdmin enforcement.
- **Phase D3 (Gym Slugs, Canonical `/g/[slug]` Routing, Profile RBAC & OAuth Onboarding):**
  - Expanded `RESERVED_GYM_SLUGS` in `src/lib/tenancy/slug-validation.ts` and added OWNER-gated concurrency-safe slug updates (`src/lib/tenancy/slug-service.ts`, `src/domains/tenancy/handlers/gym-slug.ts`, `src/app/api/gym/slug/route.ts`).
  - Added canonical `/g/[slug]` server-resolved workspace routing (`src/lib/tenancy/tenant-router.ts`, `src/app/g/[slug]/page.tsx`, `src/components/tenancy/ActivateGymWorkspaceButton.tsx`) and synchronized multi-org `account-context` + `gym-context` switching in `src/domains/tenancy/handlers/gym-context.ts`.
  - Extracted and hardened `/api/gym/profile` into `src/domains/tenancy/handlers/gym-profile.ts` (shrinking `eslint.grandfather-prisma-routes.json`), separating `OWNER`, `ADMIN`, `MANAGER`, and denying `RECEPTIONIST`/`TRAINER`/`STAFF`/`MEMBER`, stripping raw `accountId` and `logoStorageKey`, preserving D2 `logoSignedUrl`, and updating `src/app/dashboard/settings/page.tsx` with server-permission-driven controls and private logo/branding/slug UI.
  - Added complete verified-email Google OAuth onboarding (`src/lib/auth/oauth-onboarding.ts`, updated `src/lib/auth.ts` & `src/lib/auth/oauth-users.ts`, atomic `oauthProvider` provisioning in `src/lib/auth/provision-owner.ts`, `src/domains/identity/handlers/oauth-onboarding.ts`, `src/app/api/auth/oauth-onboarding/route.ts`, `src/app/onboarding/page.tsx`, and OAuth error banners in `src/app/login/page.tsx`).
  - Added `docs/PHASE_D3_IMPLEMENTATION.md` and automated Phase D3 tests in `src/domains/tenancy/__tests__/phase-d3-routing-rbac.test.ts` and `src/domains/identity/__tests__/phase-d3-oauth-onboarding.test.ts`.
