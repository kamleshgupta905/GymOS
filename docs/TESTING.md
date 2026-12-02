# Verification record

Date: 2 December 2026. Baseline `d037b6e`, implementation branch `feat/gymos-production-platform`. All database verification used local disposable PostgreSQL 16 (`gymos_test` and a fresh `gymos_test_migrations` full-history replay), not customer infrastructure.

| Check | Observed result |
| --- | --- |
| Existing baseline Jest | 49 suites / 357 tests passed |
| Updated Jest CI suite | 54 suites / 389 tests passed |
| Payment edge cases, workflows and dedupe | 3 suites / 27 tests passed against PostgreSQL |
| Worker / cron / multi-branch SQL integration | 21 assertions passed; mock WhatsApp provider only |
| Owner login, dashboard/navigation, renewal smoke | 10 Playwright tests passed against production build with ephemeral local TLS |
| Member complete browser flow | 1 Playwright scenario passed: activate once, sign in, QR, own data, owner API denial, booking/cancel, inbox/read, mobile overflow and old-session revocation |
| App and script type checking | Passed |
| Prisma | Additive migrations applied successfully to local PostgreSQL; schema validated |
| Production Next.js build | Passed on Next.js 16.4.6 |
| Compiled worker | esbuild passed; native health endpoint returned HTTP 200 |
| AWS CloudFormation | cfn-lint 1.61.0 passed; five scoped Guard policies passed; AWS Core ValidateTemplate succeeded; no stack created |
| Docker image | Local VFS disk limit prevented the build; GitHub CI successfully built the image and verified container HTTP health against disposable PostgreSQL |
| Dependencies | npm audit reduced 54 advisories (8 critical) to 23 (0 critical, 4 high, 18 moderate, 1 low). Remaining high advisories are Prisma CLI/config dependencies requiring a planned major upgrade |

Existing Phase 2 and Phase C PostgreSQL integrity/security validators passed on the fresh migration replay. SaaS D4–D9 PostgreSQL 16 validator also passed (entitlements, manual payment uniqueness/verification, super admin authorization and lifecycle deduplication).

## Important coverage

SQL acceptance proves concurrent enqueue idempotency; one claim per sending identity; sender leases/30-second interval; 45/day gym and shared-sender quotas; quota CHECK constraint; new calendar-day capacity; opted-out recipient cancellation; disconnect queue retention; stale processing → UNKNOWN; no uncontrolled uncertain retry; stopped campaign cancellation; cross-tenant member/branch FK rejection; staff access to two granted branches; rejection of another business; concurrent cron admission.

Unit coverage adds authenticated credential encryption, template-only provider requests, timeout/rate-limit handling, push endpoint SSRF restrictions, generic push payloads, expired-token cleanup, failure tracking, signed member claims/origin checks and production demo-data write prevention.

## Reproduce

Run `npm ci`, `npx prisma generate`, `npm run test:ci -- --runInBand`, `npm run lint`, `npm run typecheck`, `npm run typecheck:scripts` and `npm run build`. For SQL tests, explicitly set GYMOS_DISPOSABLE_DB=1 and a local database URL whose name contains gymos_test, apply migrations, then run `npm run test:worker:pg`. The script removes only its own fixtures. Never use a customer database.

Browser CI uses `scripts/start-e2e-server.mjs` to serve the production build behind ephemeral HTTPS on port 3443. It requires OpenSSL and Chromium. Local Cloud verification used installed `/usr/bin/chromium`; CI installs Playwright Chromium.

Unverified: real Meta delivery, provider charge configuration, signed delivery webhooks, live browser push, physical Android/iOS installation, Arm64 container execution, production migrations, Vercel preview/staging, live cron and realistic load/soak testing. Passing local tests is not production certification.

## Remote CI evidence

All six jobs passed for application source commit `c3af58e`: [CI run 46767403329](https://github.com/kamleshgupta905/GymOS/actions/runs/46767403329). This includes Docker image build and runtime health, production browser tests, dependency checks, full migration/legacy-preservation/rollback gates and PostgreSQL validators. A later documentation-only update records these outcomes and the blocked Vercel preview.
