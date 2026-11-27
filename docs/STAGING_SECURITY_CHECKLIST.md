# GymOS Phase D2 + D3 — Staging Security Sign-Off Checklist

**Status:** Pre-Staging Security Gate  
**Target Branch / HEAD:** `main` @ `d492a5b43eabce23013e62f56b82f359a36dc220`

---

## 1. Environment & Feature Flag Controls

- [ ] `ENABLE_PUBLIC_SIGNUP` defaults to `"false"` (only flipped momentarily in controlled staging test windows if explicitly approved by operator).
- [ ] `ENABLE_PUBLIC_DEMO` remains `"false"`.
- [ ] `ALLOW_DEMO_ACCOUNT_AUTO_LINK` remains `"false"`; `ENABLE_DEV_SELF_HEAL` remains `"false"` / unset (`assertProductionEnv()` runs via `src/instrumentation.ts` under Vercel `NODE_ENV="production"`).
- [ ] `SAAS_UPI_VPA` / personal UPI QR remain unset/unconfigured unless explicitly approved.
- [ ] Staging `DATABASE_URL` (Supabase Transaction Pooler `:6543`) and `DIRECT_DATABASE_URL` (Direct `:5432` or IPv4 Session Pooler `:5432`) point exclusively to isolated staging Supabase Free DB (zero prod credentials mixed).
- [ ] Staging `NEXTAUTH_SECRET`, `CRON_SECRET`, and `QR_SECRET` are independent high-entropy values (`>= 16` chars).
- [ ] Staging `SUPABASE_SERVICE_ROLE_KEY` and `TURNSTILE_SECRET_KEY` are server-only (never exposed in `NEXT_PUBLIC_*` or browser responses).
- [ ] Staging `SUPABASE_STORAGE_BUCKET` (`gymos-private`) is private with zero anonymous `SELECT`/object read policies.

## 2. Authentication & Session Cookie Security

- [ ] `NEXTAUTH_URL` equals exact `https://<project-name>.vercel.app` from dedicated `gymos-staging` Vercel project Production scope (never dynamic PR Preview URLs; no custom domain purchase required).
- [ ] Reverse proxy sets accurate `x-forwarded-proto: https` and `host`.
- [ ] `src/middleware.ts` `getToken` uses the identical cookie name and `secureCookie` boolean as `shouldUseSecureAuthCookie` / `auth-cookie.ts`.
- [ ] `gymos_oauth_onboarding` cookie is `HttpOnly`, `SameSite=Lax`, `Secure=true` over HTTPS, and cleared immediately upon onboarding completion.
- [ ] Handoff tokens expire at `120s`, require `iss="gymos.auth"` and `aud="gymos.onboarding"`, and use `timingSafeEqual`.
- [ ] Google sign-in requires `email_verified === true` (`allowDangerousEmailAccountLinking: true` in `auth.ts` flagged for pre-production linking review); GitHub retains `allowDangerousEmailAccountLinking: false`.

## 3. Bot Protection, Rate Limiting & CSRF

- [ ] `TURNSTILE_ALLOWED_HOSTNAMES` explicitly lists staging hostname(s); arbitrary hosts rejected.
- [ ] Turnstile Siteverify enforces `expectedAction`, `expectedHostname`, 5000ms timeout, and fail-closed `REPLAY_STORE_UNAVAILABLE` via PostgreSQL `"RateLimitBucket"` (`turnstile:used:<sha256>`).
- [ ] CSP headers (`src/lib/security/headers.ts`) permit `https://challenges.cloudflare.com` in `script-src` and `frame-src` without broadening to wildcard `*`.
- [ ] Mutating onboarding/auth endpoints validate `isSameOriginMutation`.
- [ ] `src/lib/middleware/pg-rate-limit.ts` connects cleanly to staging PostgreSQL `"RateLimitBucket"`.

## 4. Storage & Multi-Tenant Isolation

- [ ] Uploads reject disallowed MIME types and oversized payloads (`member_photo` <= 512KB, `gym_logo` <= 2MB fit Vercel's 4.5 MB cap; `tenant_document` & `saas_upi_proof` 5MB policies must use direct signed uploads or a <4.5 MB cap in Phase D6+ before proxying through Vercel serverless routes).
- [ ] Never activate a SaaS subscription from a proof screenshot alone (manual Super Admin verification required in D7).
- [ ] Keys are tenant-scoped; cross-tenant read/signed-URL/delete requests return `403`/`404`.
- [ ] Member photo and gym logo deletion use conditional DB updates matching exact previously-read storage keys and only remove storage objects after DB reference update succeeds.
- [ ] Cross-account `saas_upi_proof` strictly requires explicit `OWNER` membership in the payment's account or `isSuperAdmin` (foreign `ADMIN` denied).

## 5. Logging & Secret Hygiene

- [ ] No raw tokens, passwords, service role keys, Turnstile secret keys, or UPI details appear in server logs or docs.
- [ ] Structured error payloads return sanitized codes (`SESSION_ISSUE_FAILED`, `SLUG_TAKEN`, `EMAIL_TAKEN`, `REPLAY_STORE_UNAVAILABLE`) without stack traces or internal DB credentials.

## 6. Emergency Rollback Triggers

Immediately roll back or disable affected ingress if any of the following occur during staging verification:
1. Any cross-tenant data, logo, photo, or signed URL leak between Gym A and Gym B.
2. Auth.js HTTPS cookie mismatch (`getToken` returning null after valid login/onboarding).
3. Unverified Google account allowed to sign in or bypass onboarding.
4. `SUPABASE_SERVICE_ROLE_KEY` or other secrets detected in client bundle, HTTP responses, or logs.
5. Replay protection (`RateLimitBucket`) failing open when DB is unreachable.

**Rollback Actions:**
- Remove `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` to disable OAuth.
- Set `ENABLE_PUBLIC_SIGNUP="false"` and `ENABLE_PUBLIC_DEMO="false"`.
- Rotate affected staging credentials and invalidate active `NEXTAUTH_SECRET` sessions if credential exposure is suspected.
