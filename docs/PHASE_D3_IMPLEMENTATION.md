# GymOS Phase D3 Implementation Summary

**Scope:** Unique Gym Slugs, Canonical Tenant Routing (`/g/[slug]`), Gym Profile & Branding RBAC, and Complete Google OAuth Onboarding.

## A. Canonical Tenant Route Decision

- **Chosen canonical route:** `/g/[slug]` (`src/app/g/[slug]/page.tsx`).
- **Why `/g/[slug]`:**
  1. `"g"` was already reserved in `RESERVED_GYM_SLUGS` from Phase D1.
  2. Short, shareable tenant portal path that avoids colliding with `/api/gym/*` or existing `/dashboard/*` operational routes.
  3. Cleanly separated from public customer lead-booking routes (`/book/[slug]` and `/widget/book/[slug]` using `Gym.publicBookSlug`).
  4. Never resolves tenant membership from slug alone or client-supplied `accountId`/`gymId`: unauthenticated requests redirect to `/login?callbackUrl=/g/<slug>`, and unknown, malformed, reserved, or unauthorized slugs render `404` (`notFound()`) identically to prevent cross-tenant slug enumeration.
  5. Super Admin read/oversight access (`User.isSuperAdmin === true && User.isActive === true`) is preserved without automatically elevating or mutating workspace membership.

## B. Unique Gym Slug System

- **Files:** `src/lib/tenancy/slug-validation.ts`, `src/lib/tenancy/slug-service.ts`, `src/domains/tenancy/handlers/gym-slug.ts`, `src/app/api/gym/slug/route.ts`.
- Expanded `RESERVED_GYM_SLUGS` with `"register"`, `"gym"`, `"members"`, `"payments"`, `"bookings"`, and `"assets"` alongside existing top-level system paths.
- Slug updates (`updateGymSlugForOwner` / `PATCH /api/gym/slug`) check both `Gym.slug` and `Gym.publicBookSlug` uniqueness across all gyms inside a transaction, handle PostgreSQL `P2002` collisions safely as `409 Conflict`, never silently rewrite an existing gym's slug to win a collision, and restrict mutations strictly to active `AccountMembership.role === "OWNER"`.

## C. Gym Profile & Branding RBAC

- **Files:** `src/domains/tenancy/handlers/gym-profile.ts`, `src/app/api/gym/profile/route.ts`, `src/app/dashboard/settings/page.tsx`, `eslint.grandfather-prisma-routes.json`.
- Extracted route logic out of `src/app/api/gym/profile/route.ts` into the tenancy domain handler (shrinking `eslint.grandfather-prisma-routes.json`).
- **Role matrix:**
  - `OWNER`: Full read/write across workspace profile, branding (`brandColor`, `tagline`, `logoUrl`), private logo management (`/api/gym/logo`), financial settings, and URL slug changes (`canEditSlug = true`).
  - `ADMIN`: Permitted gym profile, branding, private logo, and financial settings; denied slug changes (`403`) and never conflated with `OWNER`.
  - `MANAGER`: Operational contact updates only (`address`, `phone`, `email`); denied branding, financial settings (omitted on `GET`), and slug updates (`403`).
  - `RECEPTIONIST`, `TRAINER`, `STAFF`, `MEMBER`: Denied (`403`) on `/api/gym/profile` and `/api/gym/slug`.
- Responses strip raw `accountId` and `logoStorageKey` while preserving Phase D2's short-lived `logoSignedUrl` and `hasPrivateLogo` flag.

## D. Complete Google OAuth Onboarding

- **Files:** `src/lib/auth/oauth-onboarding.ts`, `src/lib/security/auth-cookie.ts`, `src/lib/security/headers.ts`, `src/lib/security/env.ts`, `src/lib/auth/oauth-users.ts`, `src/lib/auth.ts`, `src/lib/auth/provision-owner.ts`, `src/lib/security/api-auth-classes.ts`, `src/domains/identity/handlers/oauth-onboarding.ts`, `src/app/api/auth/oauth-onboarding/route.ts`, `src/app/api/auth/oauth-onboarding/handoff/route.ts`, `src/app/onboarding/page.tsx`, `src/app/login/page.tsx`.
- Enforces provider email verification (`email_verified === true` across Google and all providers; dangerous email linking disabled for GitHub) before account linking or onboarding.
- **Case A (Existing user):** Preserves direct login and existing roles (`isSuperAdmin`, `ADMIN`, `MANAGER`, etc.), links `UserAuthProvider` once without duplicate accounts/gyms, and works even when `ENABLE_PUBLIC_SIGNUP="false"`.
- **Case B (New verified Google user):** Obeys `isPublicSignupEnabled()`; issues a short-lived (120s) HMAC handoff token to `/api/auth/oauth-onboarding/handoff` which exchanges it into a 15-minute `HttpOnly`, `SameSite=Lax`, HTTPS-`Secure` cookie (`gymos_oauth_onboarding` with `iss`/`aud`/`purpose` checks and timing-safe HMAC verification) before redirecting to `/onboarding`; fails closed on Turnstile in production (`503` if secret/site key missing or mismatched); atomically provisions `{ Account, Gym, SaasSubscription(trial-pro-48h, 48h), User, OWNER AccountMembership, UserAuthProvider }` inside one transaction; and recovers explicitly with `503 SESSION_ISSUE_FAILED` if session-cookie encryption fails.
- **Session parity & CSP:** Unified `shouldUseSecureAuthCookie` across `src/middleware.ts` and `issueOAuthSessionCookie`, and allowlisted `https://challenges.cloudflare.com` in CSP `script-src` and `frame-src`.
