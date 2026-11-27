# GymOS Free-Tier Private Staging Readiness Guide

> **Deployment State:** **NOT DEPLOYED.** No Vercel project, Supabase project, remote database migration, or live cloud service has been provisioned yet. Vercel Hobby is non-commercial only and Supabase Free has resource/inactivity limits (`500 MB` DB, `1 GB` storage, `5 GB` egress, pauses after `7` days of database inactivity, no automated backups).

This guide consolidates the private free-tier staging baseline for **Vercel Hobby** (`bom1`, `*.vercel.app`) + **Supabase Free** (`ap-south-1`, `gymos-private`) without AWS, Hostinger, Firebase, or paid gateways. Detailed setup runbooks remain in `docs/STAGING_*.md`.

## 1. Environment Variable Classification Matrix (Names Only — Never Commit Secrets)

| Variable Name | Classification | Notes |
|---|---|---|
| `DATABASE_URL` | Required local + Vercel Staging (Supabase) | Supabase `:6543` transaction pooler (`pgbouncer=true` appended by `src/lib/prisma-env.ts`); local PG URL in local dev |
| `DIRECT_DATABASE_URL` | Required local + Supabase Migrations | Supabase `:5432` direct/session pooler for `prisma migrate deploy` & seeding |
| `NEXTAUTH_URL` | Required local + Vercel Staging | Canonical `https://<project>.vercel.app` in staging; `http://localhost:3000` locally |
| `NEXTAUTH_SECRET` | Required local + Vercel Staging | `>= 32` random chars; rejected on Vercel boot if weak/missing |
| `CRON_SECRET` | Required Vercel Staging (optional local) | `>= 32` random chars; required in `NODE_ENV="production"` for `/api/cron/unified` |
| `QR_SECRET` | Recommended Vercel Staging (optional local) | Dedicated `>= 32` char HMAC secret for attendance QR & SaaS UPI order tokens |
| `NEXT_PUBLIC_SUPABASE_URL` | Required Vercel Staging + Supabase | HTTPS Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Required Vercel Staging + Supabase | **Server-only** private storage admin key (`PrivateStorageAdapter`) |
| `SUPABASE_STORAGE_BUCKET` | Required Vercel Staging + Supabase | `"gymos-private"` (private bucket only) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Optional | Referenced only by unused `src/lib/supabase/server.ts` helper |
| `NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY` | Required Vercel Staging when signup tested | Cloudflare Free widget site key bound to `<project>.vercel.app` |
| `TURNSTILE_SECRET_KEY` *(or `CLOUDFLARE_TURNSTILE_SECRET_KEY`)* | Required Vercel Staging when signup enabled | Server-only Cloudflare Siteverify key; fails closed `503` if unset when signup enabled |
| `TURNSTILE_ALLOWED_HOSTNAMES` | Recommended Vercel Staging | `<project>.vercel.app` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Required Vercel Staging (Google OAuth) | Dedicated staging Google OAuth Web client |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Optional (omit in staging) | Legacy GitHub OAuth |
| `ENABLE_PUBLIC_SIGNUP` | Required (`"false"` default) | **Requires user approval** before toggling `"true"` in staging QA window |
| `ENABLE_PUBLIC_DEMO` | Required (`"false"`) | **Must remain `"false"`** (`env.ts` blocks `"true"` in production) |
| `ALLOW_DEMO_ACCOUNT_AUTO_LINK` | Required (`"false"`) | **Must remain `"false"`** (`env.ts` blocks `"true"` in production) |
| `ENABLE_DEV_SELF_HEAL` | Must remain unset / `"false"` | Local dev only |
| `SAAS_UPI_VPA` / `SAAS_UPI_PAYEE_NAME` | **Not configured / Must remain empty** | **Requires user approval**; billing instructions fail safely (`configured: false`) while unset |
| `NEXT_PUBLIC_APP_NAME` / `NEXT_PUBLIC_MARKETING_SITE_URL` | Optional | Defaults to `"GymOS"` / canonical app URL |
| `FIREBASE_*` / `RAZORPAY_*` / `ENABLE_AGENT_API` | Optional / Disabled | Leave unset on zero-paid-infra staging |

## 2. Step-by-Step Free-Tier Staging Checklist (Awaiting User Approval)

### A. Supabase Free (Manual — Requires User Approval)
- [ ] Create one dedicated Supabase Free project in `ap-south-1` (Mumbai). Note `500 MB` DB, `1 GB` storage, `5 GB` egress, 7-day idle pause, and zero automatic backups.
- [ ] Copy Transaction Pooler (`:6543`) URL for `DATABASE_URL` and Direct/Session Pooler (`:5432`) URL for `DIRECT_DATABASE_URL`.
- [ ] Copy Project URL (`NEXT_PUBLIC_SUPABASE_URL`) and server-only `service_role` key (`SUPABASE_SERVICE_ROLE_KEY`).
- [ ] Create private storage bucket **`gymos-private`** (`Public bucket = OFF`, zero public/anon RLS policies).
- [ ] **Only after user approval:** apply all migrations via `DIRECT_DATABASE_URL` (`npx prisma migrate deploy`, including `20261126000100` through `20261126000500`) and run `npm run db:seed:gymos`.

### B. Vercel Hobby (Manual — Requires User Approval)
- [ ] Import `kamleshgupta905/GymOS` (`main`) into a dedicated Vercel Hobby project (`gymos-staging`, non-commercial staging use only).
- [ ] Confirm Next.js framework preset, `npm run vercel-build`, Node.js `24.x`, region `bom1`, and **Fluid Compute enabled** (`maxDuration = 300` on `/api/cron/unified` requires Fluid Compute on Hobby; otherwise Hobby caps at `60s`).
- [ ] Configure all required env vars in Vercel Project Settings (`DATABASE_URL`, `DIRECT_DATABASE_URL`, `NEXTAUTH_URL`, `NEXTAUTH_SECRET`, `CRON_SECRET`, `QR_SECRET`, Supabase, Turnstile, Google OAuth).
- [ ] Keep `ENABLE_PUBLIC_SIGNUP="false"`, `ENABLE_PUBLIC_DEMO="false"`, `ALLOW_DEMO_ACCOUNT_AUTO_LINK="false"`, and `SAAS_UPI_VPA` empty until QA window approval.
- [ ] Enable Vercel Deployment Protection (where available on account) for private staging access.

### C. Verification & Acceptance Testing (Pending Live Staging)
- [ ] Local & CI gates verified: `typecheck`, `typecheck:scripts`, ESLint (`0` errors), `42/42` mocked Jest `test:ci` suites (`326` tests), `audit:d4-write-gates`, `audit:mutating-zod`, `audit:tenant-scope:p0`, `audit:api-routes:check`, `openapi:check`, `npm run build`, plus CI PG16 `prisma-migrate` (`db:validate:phase4-d4-d9`).
- [ ] Unauthenticated public pages: `/`, `/features`, `/pricing` (`trial-pro-48h` excluded), `/contact`, `/privacy`, `/terms`.
- [ ] Owner signup (Turnstile + Terms acceptance) & Google OAuth onboarding (`/onboarding`), verifying atomic Account/Gym/OWNER/48h trial creation (`PG NOW()`).
- [ ] Branch & tenant isolation across Gym A vs Gym B (`/g/[slug]`, headers/cookies).
- [ ] RBAC matrix across `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `TRAINER`, `STAFF`, `MEMBER`.
- [ ] Private uploads (`member_photo` <= 512 KB, `gym_logo` <= 2 MB, `saas_upi_proof` <= 4 MB) & short-lived signed URLs (`60–300s`) in `gymos-private`; direct bucket access denied.
- [ ] 48-hour trial expiration enforcement (`402`), read-only preservation, billing/support access, UPI order (`configured: false` until approved), UTR + proof submission (`SaasUpiPayment_one_pending_per_account_idx`), manual Super Admin verification (`/super-admin`), and `/api/cron/unified` execution.
