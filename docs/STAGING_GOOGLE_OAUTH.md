# GymOS Phase D3 — Staging Google OAuth Integration Runbook

**Status:** Staging Integration Runbook (Pre-Cloud Setup)  
**Target Branch / HEAD:** `main` @ `d492a5b43eabce23013e62f56b82f359a36dc220`  
**Important Rule:** Do not enable `ENABLE_PUBLIC_SIGNUP="true"` or `ENABLE_PUBLIC_DEMO="true"` without explicit operator authorization. Use an unprivileged staging Google Cloud project and placeholder/staging OAuth credentials only.

---

## 1. Purpose & Architecture Overview

GymOS Phase D3 implements invite-safe, domain-hardened Google OAuth login and new-owner onboarding:

1. **Auth.js Provider Layer (`src/lib/auth.ts` & `src/lib/auth/oauth-users.ts`):**
   - Both Google (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`) and GitHub providers explicitly set `allowDangerousEmailAccountLinking: false`.
   - `callbacks.signIn` enforces `isOAuthEmailVerified()` (`email_verified === true`) before calling `resolveOAuthSignInOutcome()`, which requires active status, rejects unlinked Super Admin email linking (`SUPER_ADMIN_LINK_BLOCKED`), and rejects conflicting external identities for an already-linked provider (`PROVIDER_IDENTITY_CONFLICT`).
2. **OAuth Handoff & Cookie Isolation (`src/lib/auth/oauth-onboarding.ts`):**
   - Verified Google users without an existing GymOS workspace receive an HMAC-signed short-lived handoff token (`oauth_onboarding_handoff`, **120s** TTL, `iss: "gymos.auth"`, `aud: "gymos.onboarding"`, constant-time `timingSafeEqual` verification).
   - Browser exchanges the handoff token via `/api/auth/oauth-onboarding/handoff` into an `HttpOnly`, `SameSite=Lax` cookie (`OAUTH_ONBOARDING_COOKIE_NAME = "gymos_oauth_onboarding"`, **15m** TTL, `oauth_onboarding_cookie`, `Secure` controlled by `shouldUseSecureAuthCookie`).
3. **Onboarding Completion (`src/app/onboarding/page.tsx`, `src/domains/identity/handlers/oauth-onboarding.ts`):**
   - Enforces `isSameOriginMutation`, Turnstile validation via `evaluateTurnstileReadiness`, and owner + workspace + 48-hour trial provisioning.
   - Issues Auth.js session cookie honoring HTTP vs HTTPS cookie naming/secure conventions (`auth-cookie.ts` shared with `src/middleware.ts` `getToken`).
   - On transient session-issue errors (`503 SESSION_ISSUE_FAILED`), UI preserves workspace creation state and routes safely to `/login?notice=workspace-created`.

---

## 2. Google Cloud Console Staging Setup

1. Create or select a dedicated **Staging** Google Cloud project (never reuse production OAuth credentials).
2. Navigate to **APIs & Services -> OAuth consent screen**:
   - User Type: **External** (Testing mode recommended for staging with explicitly listed test Google accounts).
   - App name: `GymOS Staging`
   - Authorized domain: `<project-name>.vercel.app` (from dedicated `gymos-staging` Vercel project; no custom domain purchase and do **not** use ephemeral Preview deployment URLs)
   - Scopes: `openid`, `email`, `profile`
3. Navigate to **APIs & Services -> Credentials -> Create Credentials -> OAuth client ID**:
   - Application type: **Web application**
   - Name: `GymOS Staging Web`
   - **Authorized JavaScript origins:**
     - `https://<project-name>.vercel.app` (dedicated `gymos-staging` Production scope URL)
     - Optional local verification: `http://localhost:3000`
   - **Authorized redirect URIs (Exact Match Required):**
     - `https://<project-name>.vercel.app/api/auth/callback/google`
     - Optional local verification: `http://localhost:3000/api/auth/callback/google`
4. Inject `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` into `gymos-staging` server env vars (never reuse production OAuth credentials) and set `NEXTAUTH_URL="https://<project-name>.vercel.app"`.

---

## 3. Staging Cookie & Proxy Verification Rules

- **HTTPS Production / Staging (`NEXTAUTH_URL=https://...` or `x-forwarded-proto: https`):**
  - Cookie prefix uses `__Secure-` / secure cookie flag via `shouldUseSecureAuthCookie`.
  - Both Auth.js session cookies and `gymos_oauth_onboarding` set `Secure=true`, `HttpOnly=true`, `SameSite=Lax`.
- **Local HTTP (`http://localhost:3000`):**
  - Cookie does **not** set `Secure`, matching `getToken` in `src/middleware.ts`.
- **Reverse Proxy:**
  - Ensure staging proxy forwards `x-forwarded-proto: https` and exact `host` matching `NEXTAUTH_URL`.

---

## 4. 12 Staging OAuth Acceptance Test Scenarios

| # | Scenario | Precondition / Action | Expected Staging Result |
| --- | --- | --- | --- |
| 1 | Existing active user Google login | Verified Google email matching active `User` | Signed into Auth.js session; redirected to `/g/[slug]/dashboard` or default route; no onboarding cookie issued |
| 2 | New verified Google user -> onboarding | Google user with no GymOS `User` signs in | Handoff issued (`120s` TTL) -> exchanged at `/api/auth/oauth-onboarding/handoff` -> redirected to `/onboarding` with `gymos_oauth_onboarding` cookie (`15m`) |
| 3 | Complete onboarding -> session issued | Submit valid gym name, Turnstile token on `/onboarding` | `201`, workspace + `trial-pro-48h` created, `gymos_oauth_onboarding` cleared, Auth.js session cookie issued, lands cleanly on `/g/[slug]/...` |
| 4 | Unverified Google email rejected | Mock/test profile with `email_verified: false` | Sign-in denied; no user created; no handoff/session cookie |
| 5 | Existing credential user vs Google verified email (`allowDangerousEmailAccountLinking: false`) | Both Google & GitHub keep `allowDangerousEmailAccountLinking: false`; verified non-Super-Admin active email links only via `resolveOAuthSignInOutcome` (`email_verified === true`) without replacing existing provider identities or linking unlinked Super Admins | Active non-Super-Admin existing user links idempotently; unlinked Super Admin (`SUPER_ADMIN_LINK_BLOCKED`) and conflicting Google sub (`PROVIDER_IDENTITY_CONFLICT`) are rejected |
| 6 | Suspended / deactivated user Google login | Existing `User` inactive/disabled | Login rejected; no valid workspace session granted |
| 7 | Expired handoff token (`>120s`) | Replay handoff token after 120s | Rejected (`400`/`401`); must re-authenticate with Google |
| 8 | Tampered / wrong-audience handoff or cookie | Modify signature, `iss`, `aud`, or purpose | Constant-time `timingSafeEqual` fails; rejected cleanly |
| 9 | Handoff token replay after workspace creation | Re-submit `/api/auth/oauth-onboarding` after completion | Rejected because user/workspace already exists or cookie cleared |
| 10 | Cross-origin CSRF on `/api/auth/oauth-onboarding` | POST with mismatched `Origin`/`Referer` | Rejected by `isSameOriginMutation` |
| 11 | Missing/invalid Turnstile on onboarding | Submit `/api/auth/oauth-onboarding` without valid Turnstile token | Rejected cleanly (`400`/`403`) via `evaluateTurnstileReadiness`; workspace NOT created |
| 12 | Session-issue failure (`503 SESSION_ISSUE_FAILED`) | Simulated failure after DB commit | Returns `503 SESSION_ISSUE_FAILED`; UI navigates cleanly to `/login?notice=workspace-created` so user can sign in without duplicate provisioning |

---

## 5. Rollback & Safe Disablement

- To disable Google OAuth immediately on staging without code changes: remove `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` from staging environment secrets and redeploy/restart.
- Verify `/api/auth/providers` omits `google` when keys are absent, and confirm `ENABLE_PUBLIC_SIGNUP` remains `"false"`.
