# GymOS Phase D2 + D3 — Staging Acceptance Test Plan

**Status:** Pre-Execution Acceptance Specification  
**Target Branch / HEAD:** `main` @ `d492a5b43eabce23013e62f56b82f359a36dc220`  
**Execution Precondition:** Do not run migrations or public signup tests against production. Execute against isolated staging DB + Supabase + Cloudflare Turnstile + Google OAuth only after operator sign-off.

---

## 1. Environment & Seed Preconditions

1. Isolated staging Supabase Free PostgreSQL 16 database migrated via `DIRECT_DATABASE_URL` (`npx prisma migrate deploy`, using Direct `:5432` or IPv4 Session Pooler `:5432`) with runtime `DATABASE_URL` using Transaction Pooler (`:6543`).
2. Seed baseline SaaS trial plan (`trial-pro-48h`):
   - `slug`: `trial-pro-48h`
   - Price: `₹0`
   - Duration: **48 hours** computed via PostgreSQL database clock (`NOW() + INTERVAL '48 hours'`)
   - `maxLocations`: `5`
   - `maxMembers`: `null` (unlimited during trial)
   - Excluded from active public paid-plan catalog
3. Staging storage bucket `gymos-private` created as **Private** (no public bucket access, zero anonymous policies).
4. Dedicated `gymos-staging` Vercel project deployed under Production scope (`https://<project-name>.vercel.app`, `bom1` Mumbai, Node `24.x`, `NODE_ENV="production"`).
5. Staging flags initially `ENABLE_PUBLIC_SIGNUP="false"`, `ENABLE_PUBLIC_DEMO="false"`, `ALLOW_DEMO_ACCOUNT_AUTO_LINK="false"`, and `ENABLE_DEV_SELF_HEAL="false"` until controlled QA window begins.

> **Roadmap Note:** SaaS commercial catalog / UPI payment proof submission / manual Super Admin verification UI & endpoints belong to Phases **D6–D9** (no paid gateways, no auto-activation from proof screenshot alone, gym member payments strictly separate from SaaS billing). D2+D3 staging acceptance validates `saas_upi_proof` RBAC isolation plus all implemented D1–D3 workflows below.

---

## 2. Phase 5 — Owner Signup & 48-Hour Trial Acceptance Matrix

Verify against PostgreSQL 16 staging instance (`src/domains/identity/handlers/signup.ts`):

| Check ID | Scenario | Verification Query / Action | Expected Result |
| --- | --- | --- | --- |
| T-01 | Valid owner signup + Turnstile + unique slug | POST `/api/auth/signup` with valid Turnstile token | `201` `{ success: true, userId, accountId, gymId, slug, trialExpiresAt, message }` |
| T-02 | Database-clock 48h expiry accuracy | Inspect `Subscription` / `Account` row timestamps vs PG `NOW()` | `trialExpiresAt` matches DB clock + `48h` (`trial-pro-48h`, ₹0, `maxLocations = 5`, `maxMembers = null`) |
| T-03 | Catalog exclusion | Fetch active public SaaS plan catalog | `trial-pro-48h` is NOT listed among purchasable paid plans |
| T-04 | Duplicate email conflict | POST `/api/auth/signup` with existing owner email | `400` (`EMAIL_TAKEN`); zero partial User/Account/Gym rows left behind |
| T-05 | Duplicate slug conflict | POST `/api/auth/signup` with existing gym `slug` | `409` (`SLUG_TAKEN`); zero partial User/Account/Gym rows left behind |
| T-06 | Missing trial plan or clock failure | Simulate absent `trial-pro-48h` in isolated test DB | `503` fail-closed; zero orphan user/gym rows |
| T-07 | Concurrency collision | Two concurrent signups with identical slug | Exactly one `201`, one `409 SLUG_TAKEN` enforced by PG unique constraint |

---

## 3. Phase 6 — Two-Gym Multi-Tenant RBAC Acceptance Matrix

Create two isolated tenants in staging: **Gym A** (`/g/gym-a`, owned by Account A) and **Gym B** (`/g/gym-b`, owned by Account B).

Test across both **UI (`/g/[slug]/settings/...`)** and **API endpoints**:

| Role (in Gym A) | View Gym A Profile | Edit Gym A Profile / Logo | Access Gym B Profile / Logo | Access Gym B Member Photos / Docs | Billing / Account Admin (Gym A) |
| --- | --- | --- | --- | --- | --- |
| `OWNER` | Allow | Allow | **Deny (403/404)** | **Deny (403/404)** | Allow |
| `ADMIN` | Allow | Allow | **Deny (403/404)** | **Deny (403/404)** | Allow (per role rules; cross-account `saas_upi_proof` denied) |
| `MANAGER` | Allow | Conditional / Profile-limited per `gym-profile.ts` | **Deny (403/404)** | **Deny (403/404)** | Deny |
| `RECEPTIONIST` | Read-only (no admin edit) | **Deny (403)** | **Deny (403/404)** | **Deny (403/404)** | Deny |
| `TRAINER` | Read-only (no admin edit) | **Deny (403)** | **Deny (403/404)** | **Deny (403/404)** | Deny |
| `STAFF` | Read-only (no admin edit) | **Deny (403)** | **Deny (403/404)** | **Deny (403/404)** | Deny |
| `MEMBER` | Scoped member view / no settings edit | **Deny (403)** | **Deny (403/404)** | **Deny (403/404)** | Deny |
| `Super Admin` (`isSuperAdmin`) | Read-only cross-tenant audit where explicitly authorized | Mutating tenant writes scoped/read-only per `gym-profile.ts` | Read-only audit where authorized | Read-only `saas_upi_proof` / support checks as authorized | Platform support only |

---

## 4. Phase 7 — Real Browser / Playwright Staging Journeys (A–E)

Executed with Chromium (`playwright.config.ts`, `BASE_URL=https://<project-name>.vercel.app`):

- **Journey A — Owner Email Signup + Turnstile + Tenant Dashboard:**
  - Load `/signup`, verify Turnstile widget renders cleanly with no CSP errors (`challenges.cloudflare.com`).
  - Complete signup -> verify redirect/login into `/g/[slug]/dashboard`, confirm 48h trial banner/data reflects `trial-pro-48h`.
- **Journey B — Google OAuth New Owner Onboarding:**
  - Trigger Google OAuth -> complete consent -> verify handoff redirect to `/onboarding` -> complete Turnstile + workspace name -> verify landing on `/g/[slug]/dashboard` with working HTTPS Auth.js session.
- **Journey C — Private Media Upload & Cross-Tenant Isolation:**
  - As Gym A Owner, upload gym logo (`<= 2MB`, JPEG/PNG/WebP) and member photo (`<= 512KB`, JPEG/PNG/WebP/GIF) -> reload page -> confirm signed URLs render cleanly (`200`), unauthenticated direct storage object URL fails (`403`/`404`), and Gym B Owner receives `403`/`404` when requesting Gym A keys or signed URLs.
  - Delete gym logo and member photo -> confirm old storage object removal and DB reference clearing.
- **Journey D — Role-Based UI & API Enforcement:**
  - Sign in as Gym A `RECEPTIONIST`, `TRAINER`, `STAFF`, `MEMBER` -> confirm settings mutations and Gym B routes are hidden in UI and return `403`/`404` at the API.
- **Journey E — Expired Trial State Inspection & Phase D4 Boundary:**
  - Inspect expired `trialExpiresAt` (`< NOW()`) record in staging DB: verify accurate PG timestamp evaluation (`trialExpiresAt < NOW()`).
  - **Known Pre-D4 Boundary:** Runtime write-blocking middleware/enforcement when a trial expires is part of **Phase D4** (not implemented yet). Staging acceptance validates DB expiry timestamp accuracy and UI display readiness; active write-blocking gates must be verified once Phase D4 is implemented before production launch.

---

## 5. Pass / Fail Gate

All checks T-01 through T-07, the complete Gym A vs Gym B RBAC matrix, all 12 Google OAuth checks, and Journeys A–D (plus DB-level timestamp verification for Journey E) must **Pass** in staging before promoting to Phase D4 or production preparation.
