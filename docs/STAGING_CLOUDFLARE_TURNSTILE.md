# GymOS Staging Cloudflare Turnstile Guide

**Implementation Files:**
- [src/lib/security/turnstile.ts](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/src/lib/security/turnstile.ts)
- [src/lib/security/headers.ts](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/src/lib/security/headers.ts)
- [src/lib/security/env.ts](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/src/lib/security/env.ts)
- Consumers: `src/domains/identity/handlers/signup.ts`, `src/domains/identity/handlers/oauth-onboarding.ts`, `src/app/signup/page.tsx`, `src/app/onboarding/page.tsx`

---

## 1. Security Mechanics Verified in Code

- **Endpoint & Secret:** Calls `https://challenges.cloudflare.com/turnstile/v0/siteverify` using server-only `TURNSTILE_SECRET_KEY` (or alias `CLOUDFLARE_TURNSTILE_SECRET_KEY`). Never reads `NEXT_PUBLIC_*` keys as secrets.
- **Hostname Verification:** `resolveTurnstileExpectedHostnames()` accepts only hostnames listed in `TURNSTILE_ALLOWED_HOSTNAMES`, `NEXTAUTH_URL`, and request `x-forwarded-host` / `host` headers (`HOSTNAME_MISMATCH` fails verification).
- **Action Verification:** Enforces `"signup"` on `POST /api/auth/signup` and `"onboarding"` on `POST /api/auth/oauth-onboarding` (`ACTION_MISMATCH` rejected with `403`).
- **Durable Replay Prevention:** Hashes token with SHA-256 (`turnstile:used:<hex>`) and records usage atomically inside PostgreSQL `"RateLimitBucket"` (`NOW() + INTERVAL '10 minutes'`); **fails closed** with `503 REPLAY_STORE_UNAVAILABLE` if PostgreSQL cannot be reached.
- **Timeout & Fail-Closed Production Behavior:** `5000` ms `AbortController` timeout (`TIMEOUT` -> `503`). Because `NODE_ENV` is `"production"` on Vercel deployments, [src/instrumentation.ts](file:///c:/Users/shri%20hari%20computer/OneDrive/Desktop/Gym%20Expand/src/instrumentation.ts) enforces `assertProductionEnv()` at boot, and missing secret or site-key/secret mismatch always fails closed with **`503`** (`oauth-onboarding.ts` & `signup.ts` never skip Turnstile on Vercel).
- **CSP Directives (`headers.ts`):** `script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com` and `frame-src 'self' https://challenges.cloudflare.com` with `default-src 'self'` and zero `*` wildcards.

---

## 2. Exact Staging Dashboard Instructions (Manual — Awaiting Approval)

1. Open **Cloudflare Dashboard -> Turnstile -> Add widget** (Free plan; no Cloudflare Workers, R2, or DNS required).
2. Name: `GymOS Staging`.
3. **Hostnames / Domains:** Add **ONLY** `<project-name>.vercel.app` from your dedicated `gymos-staging` Vercel project's Production deployment scope (no custom domain purchase; do **not** rely on ephemeral PR Preview URLs and do not mix `localhost` or production hostnames).
4. **Widget Mode:** Managed (Cloudflare Free).
5. Copy keys to `gymos-staging` Vercel environment variables:
   - `NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY` = Staging Site Key (Client + Server build/runtime)
   - `TURNSTILE_SECRET_KEY` = Staging Secret Key (Server-only runtime)
   - `TURNSTILE_ALLOWED_HOSTNAMES` = `<project-name>.vercel.app` (matches stable Vercel hostname exactly)
6. Ensure `ENABLE_PUBLIC_SIGNUP` stays `false` until configuration is verified; do **not** use Cloudflare test dummy keys (`1x0000...` / `2x0000...`) in live staging validation.

---

## 3. Staging Turnstile Test Scenarios (9 Required Cases)

| # | Scenario | Endpoint / Action | Expected Status & Behavior |
|---|---|---|---|
| 1 | Valid live Turnstile token completed on staging `/signup` or `/onboarding` | `POST /api/auth/signup` (`"signup"`) / `POST /api/auth/oauth-onboarding` (`"onboarding"`) | `201`, workspace created, digest recorded in `RateLimitBucket` |
| 2 | Invalid / fabricated `turnstileToken` string | Both endpoints | `403 Security verification failed` |
| 3 | Expired Turnstile token (`timeout-or-duplicate` or >5m old) | Both endpoints | `403 Security verification failed` |
| 4 | Replayed valid token submitted twice | Second POST | `403` (`REPLAYED_TOKEN` blocked by PG `RateLimitBucket` before Siteverify) |
| 5 | Token generated under wrong hostname (not matching `NEXTAUTH_URL` / `TURNSTILE_ALLOWED_HOSTNAMES`) | Both endpoints | `403` (`HOSTNAME_MISMATCH`) |
| 6 | Token from `"signup"` submitted to `"onboarding"` endpoint (or mismatch) | `POST /api/auth/oauth-onboarding` | `403` (`ACTION_MISMATCH`) |
| 7 | Missing `TURNSTILE_SECRET_KEY` or secret/site-key mismatch with `NODE_ENV="production"` | `GET` / `POST /api/auth/oauth-onboarding` & `POST /api/auth/signup` | **`503`** fail closed (never skips verification) |
| 8 | Upstream timeout or Siteverify `5xx` outage | Both endpoints | **`503 Security verification service is unavailable`** |
| 9 | PostgreSQL unavailable during `RateLimitBucket` replay check | Both endpoints | **`503 REPLAY_STORE_UNAVAILABLE`** fail closed |

---

## 4. Rollback / Recovery
- If CSP blocks Turnstile scripts/frames in staging browser DevTools Console, inspect the `Content-Security-Policy` response header from middleware (`https://challenges.cloudflare.com` in both `script-src` and `frame-src`).
- To halt bot abuse or misconfiguration immediately, set `ENABLE_PUBLIC_SIGNUP="false"` or rotate the Turnstile Secret Key in Cloudflare Dashboard + staging host env.
