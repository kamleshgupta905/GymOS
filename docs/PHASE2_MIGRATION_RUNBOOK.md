# GymOS Phase 2 Migration & Rollback Runbook

**Status:** Migration SQL prepared & schema validated locally; **NOT executed against any live staging or production database yet** (no local PostgreSQL server is running).

## 1. Pre-Migration Checklist (Required Before Running on Any DB)

1. Take a verified `pg_dump` backup (`docs/DATABASE_AND_STORAGE.md`).
2. Test `npx prisma migrate deploy` + `npx tsx prisma/seed-gymos.ts` on a staging clone of production first.
3. Verify zero duplicate `Gym.slug` or cross-account `AccountMembership` anomalies prior to deploy.

## 2. Prepared Migrations (Additive-First)

1. `20261126000100_gymos_tenancy_trials_rbac` — Extends `AccountMemberRole` (`MANAGER`, `RECEPTIONIST`, `TRAINER`), adds `TenantStatus`, `Account` trial/demo/suspension fields (existing accounts backfilled to `ACTIVE`, `>= 48h` `CHECK`), `Gym` slug/subdomain/branding/onboarding + `UNIQUE (id, accountId)`, `User.isSuperAdmin`, `AccountMembership.gymId` + composite FK `("gymId", "accountId") -> "Gym"("id", "accountId")`, `RbacRolePermission`, and `Member.externalCode` + `UNIQUE (id, gymId)` on `Member`, `Plan`, `Bill`.
2. `20261126000200_gymos_saas_billing_support` — Adds `SaasPlan`, `SaasSubscription` (with `ACTIVE` period `CHECK`), `SaasUpiPayment` (with `amount > 0` and `VERIFIED` verifier `CHECK` so screenshot uploads alone cannot activate), and `SupportTicket` (with composite `("gymId", "accountId")` FK).
3. `20261126000300_gymos_security_recovery_notifications` — Adds `RateLimitBucket`, extends `PasswordResetToken` (`accountId`, `gymId`, `issuedByUserId`, `purpose`), adds `FcmDeviceToken`, and extends `StaffNotification` (`accountId`, `type`, `actionUrl`, `metadata`, independent `pushStatus` tracking).

## 3. Rollback Considerations

Because all 3 migrations are **strictly additive**:
- Existing customer rows in `Account`, `Gym`, `User`, `Member`, `Membership`, `Payment`, `Bill`, `Attendance`, `Expense`, `Salary`, `Workout`, and `DietPlanAssignment` are **never dropped or truncated**.
- **PostgreSQL Enum Caveat:** Values added via `ALTER TYPE "AccountMemberRole" ADD VALUE` cannot be dropped without recreating the enum type; keeping unused enum values is safe in PostgreSQL.
- **Logical Rollback (if needed before Phase 3 traffic):**
  1. Restore the pre-migration `pg_dump` backup (cleanest full rollback), OR
  2. Drop new tables in reverse order (`FcmDeviceToken`, `RateLimitBucket`, `SupportTicket`, `SaasUpiPayment`, `SaasSubscription`, `SaasPlan`, `RbacRolePermission`) and drop added columns/constraints on `StaffNotification`, `PasswordResetToken`, `AccountMembership`, `User`, `Gym`, `Account`, `Member`, `Plan`, `Bill`.
