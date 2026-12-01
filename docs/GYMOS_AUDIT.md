# GymOS implementation audit

Audited baseline: `d037b6e` on 2 December 2026. Scope: tracked source, route inventory, schema/migrations, CI, recent fixes and existing tests. No production database or deployment credentials were available. Historical readiness documents are evidence of intended checks, not proof of current deployment.

| Priority | Finding | Evidence / action |
| --- | --- | --- |
| P0 | Member APIs and pages require an owner JWT at middleware despite using a separate member cookie | `api-auth-classes.ts` omits member auth class; fix edge classification and enforce member identity in handlers |
| P0 | Legacy service worker caches authenticated HTML across sessions | `public/sw.js` precaches `/dashboard`; replace with public offline fallback only, purge legacy caches |
| P1 | WhatsApp is disabled, campaign queue merely changes a status | `lib/whatsapp.ts`, `meta-cloud.ts`, `domains/campaigns/service.ts`; implement durable DB queue, quota reservation, provider boundary and worker |
| P1 | OTP reports success without delivering any code outside development | `domains/member-auth/otp.ts`; fail closed until delivery exists; add password activation/recovery through staff-issued single-use links |
| P1 | Member session accepts non-finite expiry, lacks server-side revocation | `member-session.ts`; validate expiration strictly and use versioned DB-backed identity sessions for new member login |
| P1 | One membership per account permits at most one explicit branch assignment | `AccountMembership @@unique([userId, accountId])`; add explicit branch-assignment relation without invalidating existing scopes |
| P1 | Financial records have cascading member deletes | Prisma `Payment.Member`, `Membership.Member`; archival exists, hard deletion needs retention review and staging migration before changing constraints |
| P1 | QR timestamp permits future/invalid timestamps; status alone can lag expiry | Attendance adapter; reject invalid/future QR and check actual renewal date |
| P1 | No production credentials, staging acceptance evidence, live worker or provider consent | Deployment blocked; do not provision paid services or send real messages |
| P2 | Member home points at owner-only attendance; classes fetch owner API | `app/member`; dedicated member summary/classes API and navigation needed |
| P2 | Remaining upstream customer-facing branding | Member layout, assistant, supplements, member admission labels; preserve NOTICE/LICENSE and compatibility identifiers |
| P2 | Browser API cache helpers can persist private data | `sw-register.ts` cacheAPIData; remove persistent API caching |
| P2 | Dependency advisory review needed | npm audit is recorded during validation; do not claim zero vulnerabilities |
| P3 | Broad feature claims exceed verified workflows | Fitness progress, push, mixed payments, waitlists, refunds, granular branch roles require individual acceptance evidence |

## Existing foundations retained

Next.js 16.1.6 / React 19, Prisma 6 PostgreSQL, NextAuth 5 beta, tenant context and role guards, SaaS entitlement checks, manual billing, signed Razorpay webhook, CRM, workouts/diets, classes, member archival, private storage, cron task isolation, structured business assistant and super admin already exist. Reuse these implementations. The checkout contains over 200 API routes and a substantial Jest suite.

Recent commits already add constant-time cron auth, per-task cron exception isolation, production self-healing guards, sensitive API middleware cache headers and CI production builds. Preserve those changes. Caching at the service-worker layer remains a separate regression.

## Verification boundary

Local disposable PostgreSQL tests and mocked provider tests are safe. Never seed or migrate the existing production database from this workspace. Live Supabase storage, Vercel cron, commercial billing, push delivery and AWS project identity must be verified separately. See IMPLEMENTATION_STATUS.md for observed test results and open requirements.

## Implementation follow-up

Two additional P0/P1 issues were found during live local verification and fixed: an empty production dashboard could auto-seed sample member/payment records, and cron admission used a non-atomic find-then-create check. Sample insertion/automatic cleanup now require an explicit non-production demo gate; concurrent cron admission now serializes with a PostgreSQL advisory lock. Regression tests cover both. New branch-grant changes also reject a branch-scoped admin attempting account-wide assignment.

Fixed findings are evidenced in TESTING.md. Remaining legacy retention, physical-device, provider-delivery, load-testing and staging items remain open; do not interpret this report as a zero-findings production audit.
