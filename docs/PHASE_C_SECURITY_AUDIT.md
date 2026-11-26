# GymOS Phase C Security Audit & 49-Finding Classification

- **Date:** 2026-11-26
- **Baseline Scanner Output:** `49` potential unscoped Prisma reads (`npm run audit:tenant-scope` at `f9db47b`)
- **Post-Remediation Scanner Output:** `39` flagged call sites (`audit:tenant-scope` / `audit:tenant-scope:p0` exits `0`), all verified as multi-line scoped false positives or legitimate global identity/cron queries (`+1` expected `user.findUnique` in new `change-password.ts`).

---

## Classification Summary

| Category | Count | Meaning |
|---|---:|---|
| **1. Confirmed Vulnerability (Remediated)** | 14 | Cross-tenant read/write/delete, missing `gymId`/`AccountMembership.gymId` check, demo fallback leak, or missing Super Admin / RBAC protection fixed in code |
| **2. Already Tenant-Scoped / False Positive** | 12 | `where` object includes `gymId` or `accountId` outside the scanner's 8-line/25-line lookaround window (plus public slug lookup) |
| **3. Legitimate Global Query** | 16 | Auth identity, global uniqueness check, OAuth client/provider lookup, Super Admin actor check, system catalog, or CRON_SECRET multi-gym iterator |
| **4. Requires Code Change (Defense-in-Depth / Gates)** | 7 | Non-isolation items overlapping flagged sites (`signup`/`oauth` gate helper, `auth.ts` JWT refresh, `trainerClient` filtering, `user-crud` `.strict()` + `AccountMembership` sync) |
| **5. Requires Further Investigation** | 0 | All 49 baseline findings inspected directly in source |

*(Total classifications below = `49` baseline findings — some vulnerabilities also had code-hardening enhancements applied together.)*

---

## Complete 49-Finding Table

| # | File & Line (Baseline) | Prisma Call | Category | Verification & Action Taken |
|---|---|---|---|---|
| 1 | `src/app/api/public/book-trial/route.ts:26` | `gym.findFirst` | 2. False positive | Public booking looks up target `Gym` by `publicBookSlug` and scopes subsequent lead/trial creation to `gym.id`. |
| 2 | `src/app/api/public/book-trial/route.ts:64` | `gym.findFirst` | 2. False positive | Public gym metadata lookup by `publicBookSlug`. |
| 3 | `src/app/api/trainers/commissions/route.ts:72` | `trainerCommission.findMany` | 1. Confirmed vuln -> Remediated | `where` had `{ gymId }`, but route lacked RBAC/trainer isolation. Now enforces `requireAuthorizedGymContext`: `TRAINER` locked to own `trainerId`, others require `canViewReports`; `POST`/`PATCH` require `adminOnly` and `updateMany` with `gymId`. |
| 4 | `src/domains/billing/handlers/list-bill-templates.ts:17` | `receiptTemplate.findMany` | 3. Legitimate global query | `ReceiptTemplate` is a system-wide catalog model (`prisma/schema.prisma`) with no `gymId`/`accountId`. |
| 5 | `src/domains/communications/adapters/prisma-reminder-log-queries.ts:83` | `reminderLog.findMany` | 2. False positive | `legacyWhere` initializes `{ gymId }` on line 68 (>8 lines before `findMany`). |
| 6 | `src/domains/expenses/adapters/prisma-expense-queries.ts:54` | `expense.findMany` | 2. False positive | `where = buildWhere(filters)` initializes `{ gymId: filters.gymId }`. |
| 7 | `src/domains/expenses/adapters/prisma-expense-queries.ts:66` | `expense.groupBy` | 2. False positive | Same `buildWhere(filters)` scoped by `gymId`. |
| 8 | `src/domains/finance/handlers/salaries.ts:86` | `salary.findMany` | 2. False positive | `where: Prisma.SalaryWhereInput = { gymId }` defined on line 54. |
| 9 | `src/domains/finance/handlers/salaries.ts:122` | `salary.groupBy` | 2. False positive | Same `where = { gymId }`. |
| 10 | `src/domains/finance/handlers/salaries.ts:133` | `salary.groupBy` | 2. False positive | Same `where = { gymId }`. |
| 11 | `src/domains/identity/handlers/password-reset.ts:96` | `user.findUnique` | 1. Confirmed vuln / 4. Code change | `userBelongsToAccount` ran first, but recovery omitted `AccountMemberRole` check, omitted `accountId`/`issuedByUserId` on `PasswordResetToken`, and allowed gym admins to issue tokens for `isSuperAdmin` users if in scope. All fixed. |
| 12 | `src/domains/identity/handlers/password-reset.ts:150` | `passwordResetToken.findFirst` | 3. Legitimate global query | Public single-use token redemption by SHA-256 `tokenHash` with `usedAt: null` and `expiresAt > now`. |
| 13 | `src/domains/identity/handlers/signup.ts:30` | `user.findFirst` | 3. Legitimate global + 4. Gate hardened | Global email uniqueness check before provisioning owner; signup gate moved to `isPublicSignupEnabled()` (`ENABLE_PUBLIC_SIGNUP`). |
| 14 | `src/domains/members/adapters/prisma-member-queries.ts:162` | `member.findMany` | 2. False positive / 4. Trainer filter added | `where` sets `gymId` on line 91 (cursor query). Added optional `trainerId` `TrainerClient` filter when called by a `TRAINER`. |
| 15 | `src/domains/members/adapters/prisma-member-queries.ts:183` | `member.findMany` | 2. False positive / 4. Trainer filter added | Same offset pagination query. |
| 16 | `src/domains/platform/cron-tasks.ts:93` | `gym.findMany` | 3. Legitimate global query | Scheduled CRON_SECRET task loads all gym IDs to invoke per-gym helpers (`syncAllAdminTasks(gym.id)`). |
| 17 | `src/domains/platform/users/handlers/list-users.ts:46` | `user.findMany` | 1. Confirmed vuln -> Remediated | Restricted to `userIds` in account, but lacked `AccountMemberRole` check and did not filter `isSuperAdmin: false` for non-Super-Admins. Remediated. |
| 18 | `src/domains/platform/users/handlers/list-users.ts:96` | `user.findUnique` | 3. Legitimate global + 4. `.strict()` | Uniqueness check on globally unique `contactNumber`. Converted schema to `.strict()`, validated `accountRole`, verified `gymId` in `accountId`, and blocked non-Owner assigning `OWNER`. |
| 19 | `src/domains/platform/users/handlers/user-crud.ts:53` | `user.findUnique` | 1. Confirmed vuln -> Remediated | `userBelongsToAccount` ran first, but lacked `AccountMemberRole` check and allowed reading `isSuperAdmin` users if associated. Remediated. |
| 20 | `src/domains/platform/users/handlers/user-crud.ts:84` | `user.findUnique` | 1. Confirmed vuln -> Remediated | Used `.passthrough()` body schema, omitted `AccountMembership` sync, and allowed non-Super-Admin mutation of `isSuperAdmin`. Converted to `.strict()`, blocked `isSuperAdmin` mutation, synced `AccountMembership`. |
| 21 | `src/domains/platform/users/handlers/user-crud.ts:88` | `user.findUnique` | 3. Legitimate global query | Global `contactNumber` uniqueness check before update. |
| 22 | `src/domains/platform/users/handlers/user-crud.ts:136` | `user.findUnique` | 1. Confirmed vuln -> Remediated | Deletion now explicitly hides/protects `isSuperAdmin` from non-Super-Admins and checks `AccountMembership.role`. |
| 23 | `src/domains/revenue-opportunities/service.ts:161` | `gym.findMany` | 3. Legitimate global query | `generateOpportunitiesForAllGyms` iterates gyms per `gym.id`. |
| 24 | `src/inngest/lifecycle-cron-functions.ts:18` | `gym.findMany` | 3. Legitimate global query | Background maintenance job loads gyms to run `syncAllAdminTasks(gym.id)`. |
| 25 | `src/lib/account-scope.ts:28` | `accountMembership.findMany` | 1. Confirmed vuln -> Remediated | Queried `isActive: true` only, causing disabled members (`isActive: false`) to fall back to `User.accountId`. Fixed to inspect all memberships and stop fallback when disabled rows exist. |
| 26 | `src/lib/account-scope.ts:42` | `user.findUnique` | 3. Legitimate identity query | Self-lookup by authenticated `userId` only when no `AccountMembership` records exist. |
| 27 | `src/lib/account-scope.ts:47` | `account.findUnique` | 2. False positive | Loads the single account matching `user.accountId`. |
| 28 | `src/lib/account-scope.ts:57` | `account.findUnique` | 1. Confirmed vuln -> Remediated | Auto-returned `DEFAULT_DEMO_ACCOUNT_ID` with `OWNER` role whenever `NODE_ENV !== "production"`, bypassing `ALLOW_DEMO_ACCOUNT_AUTO_LINK` / `ENABLE_PUBLIC_DEMO`. Now gated by `isPublicDemoEnabled()`. |
| 29 | `src/lib/account-scope.ts:83` | `accountMembership.findUnique` | 1. Confirmed vuln -> Remediated | Ignored `AccountMembership.gymId` (branch-level restriction). Updated `getAccountMemberRole(userId, accountId, gymId?)` + added `getEffectiveRoleForGym`. |
| 30 | `src/lib/account-scope.ts:89` | `user.findUnique` | 1. Confirmed vuln -> Remediated | Fell back to legacy `user.accountId` even when an explicit membership was inactive or bound to a different `gymId`. Now returns `null` when restricted. |
| 31 | `src/lib/account-user-scope.ts:13` | `user.findMany` | 2. False positive | Scoped via `where: { accountId }`. |
| 32 | `src/lib/account-user-scope.ts:17` | `accountMembership.findMany` | 2. False positive | Scoped via `where: { accountId, isActive: true }`. |
| 33 | `src/lib/auth/oauth-users.ts:20` | `userAuthProvider.findUnique` | 3. Legitimate global query | OAuth provider link lookup by `(provider, providerUserId)`. |
| 34 | `src/lib/auth/oauth-users.ts:30` | `user.findUnique` | 3. Legitimate global + 4. Gate hardened | OAuth email match lookup; new OAuth signup gated by `isPublicSignupEnabled()`. |
| 35 | `src/lib/auth/provision-owner.ts:72` | `user.findFirst` | 3. Legitimate global query | `findUserByLoginIdentifier` during credential authentication. |
| 36 | `src/lib/auth.ts:203` | `user.findUnique` | 4. Legitimate global + JWT sync expanded | Session `jwt` refresh by `token.id`. Expanded to refresh `isSuperAdmin`, `mustChangePassword`, and `role` (and on `trigger === "update"` or `mustChangePassword === true`). |
| 37 | `src/lib/cron/job-tracker.ts:13` | `jobExecution.findFirst` | 3. Legitimate global query | System job lock model `JobExecution` has no tenant column. |
| 38 | `src/lib/member-protection.ts:219` | `member.findMany` | 1. Confirmed vuln -> Remediated | `getNextSequentialMemberId()` queried `MEM-*` globally across all tenants and `admission.service.ts:111` omitted `gymId`. Now requires `gymId` and filters `{ gymId, id: { startsWith: 'MEM-' } }`. |
| 39 | `src/lib/member-protection.ts:244` | `member.findFirst` | 1. Confirmed vuln -> Remediated | `getProtectedMemberStats()` counted and queried `MEM-*` globally across all tenants. Now requires `gymId` and filters all 3 queries by `gymId`. |
| 40 | `src/lib/oauth/clients.ts:70` | `oAuthClient.findUnique` | 3. Legitimate global query | M2M OAuth client lookup by unique `clientId`. |
| 41 | `src/lib/saas/verify-upi-payment.ts:47` | `user.findUnique` | 3. Legitimate global query | Verifies `actor.isActive && actor.isSuperAdmin` prior to platform UPI approval/rejection. |
| 42 | `src/lib/services/member.service.ts:197` | `member.findMany` | 2. False positive | `where = { gymId }` set on line 181 (cursor pagination). |
| 43 | `src/lib/services/member.service.ts:247` | `member.findMany` | 2. False positive | Same `where = { gymId }` (offset pagination). |
| 44 | `src/lib/services/membership.service.ts:227` | `membership.findFirst` | 1. Confirmed vuln -> Remediated | `hasActiveMembership(memberId)` accepted no `gymId`. Now requires `gymId` and scopes `{ memberId, gymId }`. |
| 45 | `src/lib/services/membership.service.ts:240` | `membership.findFirst` | 1. Confirmed vuln -> Remediated | `getCurrentMembership` and `shouldExtendMembership` lacked `gymId`; `createOrExtendMembership` now scopes all reads and writes with `gymId`. |
| 46 | `src/lib/services/payment.service.ts:352` | `payment.findUnique` | 1. Confirmed vuln -> Remediated | `deleteDuplicatePayment(paymentId, ...)` read and deleted `Payment` globally by `id` alone; `createPayment` leaked existence via post-read `gymId` compare. Now requires `gymId` and uses `findFirst({ where: { id, gymId } })` + `deleteMany({ where: { id, gymId } })`. |
| 47 | `src/lib/services/status-updater.service.ts:91` | `membership.findMany` | 1. Confirmed vuln -> Remediated | `updateAllExpiredMemberStatuses()` read & updated all tenants globally. Now requires `{ gymId }` or explicit `{ allowGlobalCron: true }` iterating per gym. |
| 48 | `src/lib/services/status-updater.service.ts:114` | `membership.findMany` | 1. Confirmed vuln -> Remediated | Same global scan loop 2. Now strictly per-gym. |
| 49 | `src/lib/services/status-updater.service.ts:152` | `member.findUnique` | 1. Confirmed vuln -> Remediated | `getMemberWithCurrentStatus` & `updateMemberStatusIfExpired` omitted `gymId`. Now require `gymId` and scope all reads/updates to `{ id: memberId, gymId }`. |

---

## Additional Phase C Hardening (Beyond the 49 Regex Hits)

1. **`mustChangePassword` End-to-End Enforcement:** Added `mustChangePassword` to NextAuth JWT/Session (`src/lib/auth.ts`, `src/types/next-auth.d.ts`), enforced redirect to `/change-password` for browser pages and `403 PASSWORD_CHANGE_REQUIRED` for API routes (`src/middleware.ts`, `src/lib/api-handler.ts`, `src/domains/tenancy/gym-context.ts`, `src/lib/rbac/route-guard.ts`), and implemented `POST /api/auth/change-password` + `src/app/change-password/page.tsx` with Zod validation, `RateLimitBucket`, and `AuditLog`.
2. **PostgreSQL Durable Login Brute-Force Protection (`RateLimitBucket`):** Updated `src/lib/auth-security.ts` (`checkLoginAllowed`, `recordFailedLogin`, `clearLoginAttempts`) to use atomic `INSERT ... ON CONFLICT DO UPDATE` against `RateLimitBucket` with case/whitespace identifier normalization and fail-safe fallback; upgraded `/api/member/otp/send` and `/api/member/otp/verify` to `withDurableRateLimit`.
3. **Super Admin Sign-In & Role Separation:** Allowed active `isSuperAdmin` users (`accountId: null`) to sign in (`src/lib/auth.ts`), prevented Super Admin enumeration/mutation by tenant admins, and separated `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `TRAINER`, and `STAFF` in `src/lib/rbac/account-roles.ts`.
4. **Branch vs Account-Wide (`gymId: null`) Enforcement & Route Authorization:** Updated `src/lib/gym-scope.ts` (`listGymsForUser`, `userCanAccessGym`, `readExplicitGymIdFromRequest`) so branch memberships restrict to one gym while `gymId: null` memberships access all gyms in the account, and enforced `requireAuthorizedGymContext` + `TrainerClient` isolation on `/api/analytics/*`, `/api/trainers/leaderboard`, `/api/trainers/commissions`, `/api/members`, `/api/members/[id]`, `/api/members/[id]/diet-plan`, `/api/members/[id]/insights`, `/api/diet-assignments/[id]/compliance`, `/api/workouts`, `/api/payments`, `/api/payments/[id]`, and `/api/attendance`.
5. **Session & API Key Secret Hardening:** `src/lib/member-session.ts` fails closed in production when `NEXTAUTH_SECRET`/`MEMBER_SESSION_SECRET` is missing; `src/lib/security/public-api-key.ts` uses `timingSafeEqual` for `/api/v1/*`; `src/lib/security/env.ts` rejects `ENABLE_PUBLIC_DEMO=true` in production.

---

## Reconciliation of the `39` Remaining `audit:tenant-scope` Call Sites

`npm run audit:tenant-scope` flags calls where `gymId` is not literally visible within the regex lookaround (`-8/+25` lines) around `prisma.<model>.find*`. Every one of the `39` remaining call sites is verified safe below:

| Group | Remaining Lines | Classification & Why Safe |
|---|---|---|
| **Already `gymId` / `accountId` scoped (multi-line or pre-built `where`)** | `public/book-trial/route.ts:26,64`; `trainers/commissions/route.ts:86`; `prisma-reminder-log-queries.ts:83`; `prisma-expense-queries.ts:54,66`; `finance/handlers/salaries.ts:86,122,133`; `prisma-member-queries.ts:166,187`; `member.service.ts:197,247`; `account-scope.ts:54`; `account-user-scope.ts:13,17` (**16**) | `where` object contains `{ gymId }` / `{ accountId }` / `{ publicBookSlug }` outside the regex window, or route enforces `requireAuthorizedGymContext` + `TRAINER` self-scoping. |
| **Account/User-scoped after explicit membership & Super Admin guards** | `password-reset.ts:115`; `list-users.ts:69`; `user-crud.ts:66,104,190`; `account-scope.ts:29,49`; `account-scope.ts:64` (gated by `isPublicDemoEnabled()`) (**8**) | Pre-gated by `userBelongsToAccount` / `listUserIdsForAccount` / `isAccountAdminRole`; `isSuperAdmin` targets shielded from non-Super-Admins; demo query gated behind `isPublicDemoEnabled()`. |
| **Legitimate global uniqueness / token / self-auth lookups** | `change-password.ts:35` (self `session.user.id`); `password-reset.ts:181` (SHA-256 `tokenHash`); `signup.ts:28` (email check); `user-crud.ts:119` (`contactNumber` unique); `oauth-users.ts:21,31`; `provision-owner.ts:72`; `auth.ts:213` (JWT `token.id`); `oauth/clients.ts:70` (`clientId`); `verify-upi-payment.ts:47` (`isSuperAdmin` check) (**10**) | Identity/token/uniqueness lookups on globally unique credentials/IDs where `gymId` does not apply. |
| **System-wide catalogs, locks & `CRON_SECRET` loops** | `list-bill-templates.ts:17` (`ReceiptTemplate`); `job-tracker.ts:13` (`JobExecution`); `platform/cron-tasks.ts:93`; `revenue-opportunities/service.ts:161`; `lifecycle-cron-functions.ts:18` (**5**) | Global system models without `gymId`, or CRON/Inngest top-level iterators that fan out per `gym.id`. |

**Total Remaining Verified Safe:** `16 + 8 + 10 + 5 = 39` (`0` unresolved tenant leaks).
