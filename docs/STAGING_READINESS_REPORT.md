# GymOS Phase D2 + D3 Staging Readiness Report

**Baseline Commit:** `d492a5b43eabce23013e62f56b82f359a36dc220` (`main`)  
**Scope:** Phase D1 (Turnstile & Owner Signup / 48h Trial), Phase D2 (Private Supabase Storage), Phase D3 (Gym Slugs, `/g/[slug]` Routing, Profile RBAC & Google OAuth Onboarding).  
**Environment Target:** Isolated Staging only (NOT a production launch).

---

## 1. Integration Verification Matrix (Observed Status)

| Integration | Unit-Tested | Mock-Tested | PostgreSQL 16 CI-Tested | Live External Service-Tested | Live Browser-Tested | Current Readiness |
|---|---|---|---|---|---|---|
| **Supabase Private Storage (`gymos-private`)** | Yes (`private-storage-adapter.test.ts`) | Yes (`phase-d2-tenant-storage.test.ts`) | Schema intact (no live bucket) | **No** (pending staging bucket & keys) | **No** | Code ready; pending staging bucket & credentials |
| **Cloudflare Turnstile** | Yes (`turnstile.test.ts`) | Yes (`phase-d1`, `phase-d3` mocked verifier) | Replay table `RateLimitBucket` tested in PG16 (`db:validate:phase4-d1`) | **No** (pending widget & Siteverify keys) | **No** | Code ready; pending Cloudflare staging widget |
| **Google OAuth Onboarding** | Yes (`phase-d3-oauth-onboarding.test.ts`) | Yes (`phase-d3-oauth-onboarding.test.ts`) | Provisioning + concurrency tested in PG16 (`db:validate:phase4-d3`) | **No** (pending Google OAuth client) | **No** | Code ready; pending Google staging OAuth client |
| **Owner Signup & 48h Trial (`trial-pro-48h`)** | Yes (`phase-d1-signup-onboarding.test.ts`) | Yes | Yes (`db:validate:phase4-d1` & `phase-d3` in CI run `45819724556`) | N/A (PG DB) | **No** | Tested in CI PG16; browser signup pending |
| **Tenant Routing (`/g/[slug]`) & Slug Uniqueness** | Yes (`phase-d3-routing-rbac.test.ts`) | Yes | Yes (`db:validate:phase4-d3` slug & `publicBookSlug` races) | N/A (PG DB) | **No** | Tested in CI PG16; browser navigation pending |
| **Gym Profile & Branding RBAC** | Yes (`phase-d3-routing-rbac.test.ts`) | Yes | Transaction isolation tested (`db:validate:phase4-d3`) | N/A | **No** | Code ready; browser role matrix pending |
| **Auth.js HTTP / HTTPS Cookies** | Yes (unmocked `@auth/core/jwt` subprocess test) | Middleware inspected statically | N/A | **No** (pending HTTPS reverse-proxy staging test) | **No** | Cookie parity verified at JWT layer; live proxy pending |

> **Honest Gate Statement:** Automated tests validate code logic and PostgreSQL 16 SQL/transaction constraints cleanly in CI (`45819724556`), **not** live Supabase Storage, live Cloudflare Turnstile Siteverify, or live Google OAuth consent redirects.

---

## 2. Classified Staging Blockers & Unresolved Risks

### Critical Blockers (Must Complete Before Staging Validation)
1. **Isolated Staging Supabase Free + Vercel `gymos-staging` Projects Not Provisioned:** Local Windows has no PostgreSQL 16 or Docker Desktop, and no isolated staging Supabase Free project (`ap-south-1` Mumbai; 500 MB DB / 1 GB storage / 5 GB egress / pauses after 7 days idle / no automated backups) or dedicated Vercel `gymos-staging` project (`https://<project-name>.vercel.app` Production scope, `bom1`, Node.js `24.x`) exists yet.
   - `DATABASE_URL`: Supabase **Transaction Pooler (`:6543`)** (IPv4-compatible for Vercel serverless runtime; normalized by `src/lib/prisma-env.ts`).
   - `DIRECT_DATABASE_URL`: **Direct (`:5432`)** (when IPv6 supported) **OR Session Pooler (`:5432`)** (IPv4-compatible) for `prisma migrate deploy` and `npm run db:seed:gymos`.
2. **External Staging Credentials Unconfigured:** `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY`, `NEXTAUTH_SECRET`, `NEXTAUTH_URL` (`https://<project-name>.vercel.app`), and `CRON_SECRET` are not set in `gymos-staging` yet. Because `NODE_ENV="production"` on Vercel, [src/instrumentation.ts](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/src/instrumentation.ts) runs `assertProductionEnv()` at boot and blocks startup on invalid/missing production config.

### High Blockers
1. **Supabase Private Bucket (`gymos-private`) Missing:** Staging bucket must be manually created with **Public access OFF** and zero public bucket policies ([STAGING_SUPABASE_STORAGE.md](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/docs/STAGING_SUPABASE_STORAGE.md)). Note for Phase D6+: Vercel caps serverless request bodies at **4.5 MB**, so 5 MB `tenant_document` and `saas_upi_proof` policies will need direct signed uploads or a tested smaller cap before routing uploads on Vercel.
2. **Cloudflare Turnstile Staging Widget Missing:** Domain mismatch or missing `TURNSTILE_SECRET_KEY` / `NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY` fails closed with `503` on Vercel (`NODE_ENV="production"`). Must bind strictly to `<project-name>.vercel.app` ([STAGING_CLOUDFLARE_TURNSTILE.md](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/docs/STAGING_CLOUDFLARE_TURNSTILE.md)).
3. **Google Cloud Console OAuth Redirect URI & Pre-Production Linking Review:** Register `https://<project-name>.vercel.app/api/auth/callback/google` in a staging OAuth client ([STAGING_GOOGLE_OAUTH.md](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/docs/STAGING_GOOGLE_OAUTH.md)). Note that Google currently sets `allowDangerousEmailAccountLinking: true` (with mandatory `email_verified === true`), whereas GitHub keeps `false` — cross-provider linking for existing users requires a separate security review before commercial production launch.

### Medium Gaps / Dependencies
1. **Runtime Trial-Expiry Write Blocking (Journey E):** `Account.trialExpiresAt` and `SaasSubscription.currentPeriodEnd` are stamped using PostgreSQL `NOW() + INTERVAL '48 hours'`, and SQL comparisons accurately evaluate expiry. However, runtime API/middleware enforcement blocking protected writes on expired trial accounts belongs to **Phase D4** (intentionally not implemented yet in D3). Staging Journey E can verify DB timestamp calculation and expiration state cleanly, while automated API write-rejection on expired trials remains blocked until Phase D4.
2. **Process-Local Handoff Nonce Cache (`consumedJtis`):** `src/lib/auth/oauth-onboarding.ts` keeps a fast-path in-memory `Map` for handoff/onboarding nonces. Multi-instance concurrency safety is still preserved authoritatively by PostgreSQL `@unique` constraints (`User.email`, `UserAuthProvider`), while strictly single-use cross-instance short-lived `oauth_onboarding_handoff` code invalidation relies on its 120-second TTL plus DB uniqueness.

### Low / Informational Notes
1. **Public Signup, Demo, Self-Heal & Hosting Gates:** Keep `ENABLE_PUBLIC_SIGNUP="false"` until preflight checks pass, keep `ENABLE_PUBLIC_DEMO="false"` and `ALLOW_DEMO_ACCOUNT_AUTO_LINK="false"`, and ensure `ENABLE_DEV_SELF_HEAL` is never `"true"` on deployed Vercel staging (`assertProductionEnv()` enforces boot hygiene). Use zero custom domain purchase and zero AWS/GCP/Firebase hosting.
