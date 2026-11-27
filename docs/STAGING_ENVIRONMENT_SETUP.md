# GymOS Staging Environment Setup & Execution Guide

**Target Branch / HEAD:** `main` @ `d492a5b43eabce23013e62f56b82f359a36dc220`  
**Hosting Decisions:** Vercel (`gymos-staging` project, `bom1` Mumbai region, Node.js `24.x`, stable `https://<project-name>.vercel.app` hostname, zero custom domain purchase) + Supabase Free (`ap-south-1` Mumbai if available, `gymos-private` private bucket) + Google OAuth (identity only) + Cloudflare Turnstile (Free).  
**Strictly Prohibited Hosting/Gateways:** Do **not** create AWS resources (EC2, RDS, S3, Load Balancers, AWS networking — even if AWS credits exist), Google Cloud hosting, Firebase hosting, Cloudflare Workers/R2, Razorpay, or Stripe. Never configure any personal UPI VPA or QR without explicit approval.  
**Never commit `.env*` files or print/paste secrets in logs or chat.**

---

## 1. Environment Variable Matrix (Verified From `src/` & `.env.example`)

Because **`NODE_ENV` is `"production"` on Vercel deployments** (both Preview and Production builds), [src/instrumentation.ts](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/src/instrumentation.ts) automatically executes `assertProductionEnv()` from [src/lib/security/env.ts](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/src/lib/security/env.ts) on server boot and **blocks boot if required production checks fail**.

### A. Server-Only Variables (NEVER Prefix `NEXT_PUBLIC_`)

| Variable Name | Purpose & Connection Rules | Required in Staging? | Validation Rule in Source |
|---|---|---|---|
| `DATABASE_URL` | **Supabase Transaction Pooler (`:6543`)** URL for Vercel serverless Prisma queries (IPv4-compatible; `src/lib/prisma-env.ts` appends `pgbouncer=true&connection_limit=10&pool_timeout=20`). Do **not** skip the `:6543` transaction pooler for serverless runtime. | **YES** | Non-empty PostgreSQL URL; `env.ts` warns if pooled URL omits `DIRECT_DATABASE_URL` |
| `DIRECT_DATABASE_URL` | **Direct Connection (`:5432`)** when client supports IPv6, **OR IPv4-compatible Session Pooler (`:5432`)** for `npx prisma migrate deploy` & `npm run db:seed:gymos`. | **YES** | Referenced by `prisma/schema.prisma` `directUrl` & `getDirectDatabaseUrl()` |
| `NEXTAUTH_URL` | Fixed canonical staging URL: **`https://<project-name>.vercel.app`** (never use dynamic Preview URLs). | **YES** | Must start with `https://` (`env.ts` & `app-env.ts`) |
| `NEXTAUTH_SECRET` | Auth.js session JWE encryption + HMAC signing key for OAuth onboarding tokens/cookies. | **YES** | Minimum `16` random chars; placeholder values rejected by `env.ts` |
| `CRON_SECRET` | Bearer secret authorizing `/api/cron/unified`. | **YES** | Required in `NODE_ENV="production"` (`>= 16` random chars) |
| `QR_SECRET` | Dedicated HMAC secret for attendance QR signing (`src/lib/qr-signing.ts`). | **Recommended** | `>= 16` random chars (preferred over falling back to `NEXTAUTH_SECRET`) |
| `GOOGLE_CLIENT_ID` | Staging Google OAuth 2.0 Web Client ID (dedicated staging client; do not reuse prod). | **YES** (OAuth) | Paired with `GOOGLE_CLIENT_SECRET` (`auth.ts`) |
| `GOOGLE_CLIENT_SECRET` | Staging Google OAuth 2.0 Client Secret. | **YES** (OAuth) | Server-only (`auth.ts`) |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Legacy GitHub OAuth provider (`allowDangerousEmailAccountLinking: false`). | Omit in staging | Leave unset |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase admin key used exclusively by `SupabasePrivateStorageAdapter`. | **YES** | Required by `private-storage.ts`; placeholder patterns rejected |
| `SUPABASE_STORAGE_BUCKET` | Private Supabase bucket name. | **YES** (`gymos-private`) | Must match `^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$`; default `gymos-private` |
| `TURNSTILE_SECRET_KEY` *(alias `CLOUDFLARE_TURNSTILE_SECRET_KEY`)* | Server-only Cloudflare Siteverify key (`src/lib/security/turnstile.ts`). | **YES** | Throws error in `env.ts` if missing while `ENABLE_PUBLIC_SIGNUP="true"`; otherwise fails closed `503` |
| `TURNSTILE_ALLOWED_HOSTNAMES` | Exact staging hostname allowlist (`<project-name>.vercel.app`). | **Recommended** | Matched alongside `NEXTAUTH_URL` host (`turnstile.ts`) |
| `ENABLE_PUBLIC_SIGNUP` | Gates `/api/auth/signup` and `/api/auth/oauth-onboarding` (`feature-gates.ts`). | **YES** (`"false"` initially) | Keep `"false"` during initial deploy; flip `"true"` on staging only during QA window |
| `ENABLE_PUBLIC_DEMO` | Demo mode gate (`feature-gates.ts` hard-returns `false` in `NODE_ENV="production"`). | **YES** (`"false"`) | **`env.ts` throws on boot if `"true"`** |
| `ALLOW_DEMO_ACCOUNT_AUTO_LINK` | Local dev auto-link flag. | **YES** (`"false"`) | **`env.ts` throws on boot if `"true"`** |
| `ENABLE_DEV_SELF_HEAL` | Dev self-heal flag (`app-env.ts`). | **YES** (`"false"` / omit) | **Must NOT be `"true"`** in deployed staging (`isDevSelfHealEnabled()`) |
| `ENABLE_AGENT_API` | Gates `/api/agent*` and `/api/mcp*` (`404` when disabled). | Omit / `"false"` | Leave unset or `"false"` |
| `SAAS_UPI_VPA` / `SAAS_UPI_PAYEE_NAME` | Future Phase D6 SaaS UPI payee settings (`.env.example`). | **Leave unset** | **Do not configure personal UPI VPA/QR** without explicit user approval |
| `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` | Optional push variables in `.env.example`. | **Leave unset** | Firebase hosting not used |
| `FITNESS360_AI_PROVIDER` / `FITNESS360_INFERENCE_ENABLED` / `FITNESS360_INFERENCE_CRON_LLM` | Rules-based inference flags (`.env.example`). | Optional | `"rules"` / `"false"` / `"false"` |
| `PROTECTED_ADMIN_PHONE_MAP` / `MEMBER_PROTECTION_ENABLED` | Optional OSS admin protection variables (`.env.example`). | Optional | Leave empty / `"false"` |

### B. Public / Browser-Inlined Variables (`NEXT_PUBLIC_*`)

| Variable Name | Purpose | Required in Staging? | Source Check |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Staging Supabase Project HTTPS URL (`https://<staging-ref>.supabase.co`). | **YES** | Must start with `https://` (`env.ts` & `private-storage.ts`) |
| `NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY` | Public Cloudflare Turnstile widget site key baked into `/signup` and `/onboarding` client bundles. | **YES** | Must be paired with `TURNSTILE_SECRET_KEY` (`env.ts`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public anon key referenced by `src/lib/supabase/server.ts` if SSR helper is used (not used by `SupabasePrivateStorageAdapter`). | Optional | Public project anon key |
| `NEXT_PUBLIC_APP_NAME` | Brand name (`GymOS`) rendered in UI/manifests (`src/lib/site-config.ts`). | Optional (`GymOS`) | Defaults to `"GymOS"` |
| `NEXT_PUBLIC_MARKETING_SITE_URL` | External redirect base for legacy marketing bookmarks (`src/middleware.ts`, `src/lib/site-config.ts`). | Optional | Set safely (e.g. `https://<project-name>.vercel.app`) when avoiding custom domain purchase |

---

## 2. Supabase Free Limits & Architecture Separation

- **Separate Environments:** Staging and production must use completely separate Supabase projects, Vercel projects, Turnstile widgets, and Google OAuth Web Clients. Never mix production data or secrets into staging.
- **Co-Located Region:** Create Supabase staging in **South Asia (Mumbai) `ap-south-1`** (if available in your Free org) to match Vercel's `bom1` Mumbai region declared in [vercel.json](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/vercel.json).
- **Supabase Free Tier Constraints (Disposable Staging Only — NOT Production Ready):**
  - **Database size:** **500 MB**
  - **File storage:** **1 GB**
  - **Network egress:** **5 GB**
  - **Inactivity pause:** Free projects **pause after 7 days of inactivity** (must resume in dashboard before running QA)
  - **Backups:** **No automated backups** (manual `pg_dump` only; commercial production requires Supabase Pro)

---

## 3. Sequential Beginner Staging Execution Plan (Do Not Execute Without Approval)

- **Stage A — Supabase Staging Project:**
  1. Create a dedicated Free Supabase project (e.g. `gymos-staging`) in **Mumbai (`ap-south-1`)**.
  2. In **Storage**, create private bucket **`gymos-private`** with **Public bucket OFF** and **zero** anonymous/public RLS policies.
  3. Under **Project Settings -> Database -> Connect**, copy **Transaction Pooler (`:6543`)** for `DATABASE_URL` and **Direct (`:5432`)** (IPv6) or **Session Pooler (`:5432`)** (IPv4) for `DIRECT_DATABASE_URL`.
  4. Under **Project Settings -> API**, copy `Project URL` (`NEXT_PUBLIC_SUPABASE_URL`) and server-only `service_role` key (`SUPABASE_SERVICE_ROLE_KEY`).
- **Stage B — Vercel `gymos-staging` Project:**
  1. Import private GitHub repo `kamleshgupta905/GymOS` into a **separate Vercel project** named `gymos-staging`.
  2. Set **Framework** = Next.js, **Build Command** = `npm run vercel-build` (existing `vercel.json`), **Node.js Version** = **`24.x`**, **Function Region** = **`bom1`**.
  3. Record the permanent **`https://<project-name>.vercel.app`** hostname assigned to `gymos-staging`'s **Production deployment scope** (do **not** rely on ephemeral PR Preview URLs for OAuth or Turnstile; do not buy a custom domain).
- **Stage C — Staging Google OAuth Client:**
  1. Create a dedicated staging Web Application OAuth client (Testing mode, tester allowlist enabled; do not reuse prod credentials).
  2. Set JavaScript origin `https://<project-name>.vercel.app` and exact redirect URI `https://<project-name>.vercel.app/api/auth/callback/google`.
- **Stage D — Staging Cloudflare Turnstile Widget:**
  1. Create a Managed Turnstile widget (`GymOS Staging`) bound strictly to `<project-name>.vercel.app`.
  2. Copy Site Key -> `NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY` and Secret Key -> `TURNSTILE_SECRET_KEY`.
- **Stage E — Environment Variables in Vercel (`gymos-staging` Production Scope):**
  1. Add all required server-only and `NEXT_PUBLIC_*` variable names from Section 1 (generating independent high-entropy `NEXTAUTH_SECRET`, `CRON_SECRET`, and `QR_SECRET` locally).
  2. Confirm `ENABLE_PUBLIC_SIGNUP="false"`, `ENABLE_PUBLIC_DEMO="false"`, `ALLOW_DEMO_ACCOUNT_AUTO_LINK="false"`, `ENABLE_DEV_SELF_HEAL="false"`, and `SAAS_UPI_VPA` unset.
- **Stage F — First Staging Deployment (Only After Explicit User Approval):**
  1. Run `npx prisma migrate deploy` against the empty staging `DIRECT_DATABASE_URL` only, then run `npm run db:seed:gymos` (`trial-pro-48h` plan & permissions).
  2. Trigger initial Vercel deploy on `gymos-staging` with `ENABLE_PUBLIC_SIGNUP="false"`.
  3. Verify `/api/health` (`database: "healthy"`), `/login`, CSP/security headers, and verify signup/onboarding fail closed (`ENABLE_PUBLIC_SIGNUP="false"`).
- **Stage G — Controlled Live Staging Acceptance Tests:**
  1. Temporarily set `ENABLE_PUBLIC_SIGNUP="true"` on `gymos-staging` only for QA, then execute [STAGING_ACCEPTANCE_TEST_PLAN.md](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/docs/STAGING_ACCEPTANCE_TEST_PLAN.md) covering Google OAuth, Turnstile, private `gymos-private` storage, Gym A vs Gym B isolation, owner workspace provisioning, exact 48h `trial-pro-48h` DB timing, Super Admin scope, and roadmap readiness (keeping gym member billing separate from SaaS billing, no auto-activation from proof screenshots alone, and zero payment gateway integration).

---

## 4. Instant Rollback & Safe Disablement

- Immediately halt new signups/onboarding by changing `ENABLE_PUBLIC_SIGNUP` to `"false"` in Vercel env vars.
- Disable Google OAuth immediately by removing `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` and redeploying `gymos-staging`.
- Rotate exposed secrets (`NEXTAUTH_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `TURNSTILE_SECRET_KEY`, `GOOGLE_CLIENT_SECRET`) and reset the disposable staging database if any tenant boundary or auth invariant fails.
