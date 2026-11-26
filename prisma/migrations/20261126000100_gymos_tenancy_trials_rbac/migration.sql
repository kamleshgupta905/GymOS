-- GymOS Phase 2 Migration 1: Multi-tenant trials, gym slugs, RBAC roles, and composite tenant FKs.
-- Additive-first, preserves all existing Fitness360 customer data.
-- Rollback note: Drop added columns/indexes/constraints/tables (RbacRolePermission, TenantStatus);
-- note PostgreSQL enum value additions on AccountMemberRole are additive and safe to leave in place.

-- 1. Extend AccountMemberRole additively (preserves existing OWNER, ADMIN, STAFF rows)
ALTER TYPE "AccountMemberRole" ADD VALUE IF NOT EXISTS 'MANAGER';
ALTER TYPE "AccountMemberRole" ADD VALUE IF NOT EXISTS 'RECEPTIONIST';
ALTER TYPE "AccountMemberRole" ADD VALUE IF NOT EXISTS 'TRAINER';

-- 2. Tenant lifecycle status enum
DO $$ BEGIN
  CREATE TYPE "TenantStatus" AS ENUM ('TRIAL', 'ACTIVE', 'EXPIRED', 'SUSPENDED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 3. Extend Account with trial, demo, and suspension fields
-- Existing accounts default to ACTIVE on creation of column, then default flips to TRIAL for new SaaS signups.
ALTER TABLE "Account"
  ADD COLUMN IF NOT EXISTS "status" "TenantStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS "trialStartedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "trialExpiresAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "trialExtendedById" TEXT,
  ADD COLUMN IF NOT EXISTS "trialExtensionNotes" TEXT,
  ADD COLUMN IF NOT EXISTS "isDemo" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "suspendedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "suspensionReason" TEXT;

ALTER TABLE "Account" ALTER COLUMN "status" SET DEFAULT 'TRIAL';

-- Mark seeded demo account if present
UPDATE "Account"
SET "isDemo" = true
WHERE "id" = 'a0000000-0000-4000-8000-000000000001'::uuid;

ALTER TABLE "Account"
  DROP CONSTRAINT IF EXISTS "Account_trial_min_48h_check",
  ADD CONSTRAINT "Account_trial_min_48h_check"
  CHECK (
    ("trialStartedAt" IS NULL AND "trialExpiresAt" IS NULL)
    OR (
      "trialStartedAt" IS NOT NULL
      AND "trialExpiresAt" IS NOT NULL
      AND "trialExpiresAt" >= "trialStartedAt" + INTERVAL '48 hours'
      AND (
        "trialExpiresAt" = "trialStartedAt" + INTERVAL '48 hours'
        OR "trialExtendedById" IS NOT NULL
      )
    )
  );

CREATE INDEX IF NOT EXISTS "Account_status_idx" ON "Account"("status");
CREATE INDEX IF NOT EXISTS "Account_trialExpiresAt_idx" ON "Account"("trialExpiresAt");
CREATE INDEX IF NOT EXISTS "Account_isDemo_idx" ON "Account"("isDemo");

-- 4. Extend Gym with path-based slug, branding, demo isolation, and onboarding tracking
ALTER TABLE "Gym"
  ADD COLUMN IF NOT EXISTS "slug" TEXT,
  ADD COLUMN IF NOT EXISTS "subdomain" TEXT,
  ADD COLUMN IF NOT EXISTS "logoStorageKey" TEXT,
  ADD COLUMN IF NOT EXISTS "brandColor" TEXT,
  ADD COLUMN IF NOT EXISTS "tagline" TEXT,
  ADD COLUMN IF NOT EXISTS "isDemo" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "onboardingSteps" JSONB,
  ADD COLUMN IF NOT EXISTS "onboardingCompletedAt" TIMESTAMP(3);

-- Deterministically backfill unique slugs for existing gyms without altering publicBookSlug
UPDATE "Gym" g
SET "slug" = CASE
  WHEN g."publicBookSlug" IS NOT NULL
    AND NULLIF(trim(both '-' from regexp_replace(lower(g."publicBookSlug"), '[^a-z0-9-]+', '-', 'g')), '') IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM "Gym" g2
      WHERE g2."id" <> g."id"
        AND trim(both '-' from regexp_replace(lower(g2."publicBookSlug"), '[^a-z0-9-]+', '-', 'g')) =
            trim(both '-' from regexp_replace(lower(g."publicBookSlug"), '[^a-z0-9-]+', '-', 'g'))
    )
  THEN trim(both '-' from regexp_replace(lower(g."publicBookSlug"), '[^a-z0-9-]+', '-', 'g'))
  ELSE 'gym-' || replace(g."id"::text, '-', '')
END
WHERE g."slug" IS NULL;

UPDATE "Gym"
SET "isDemo" = true,
    "slug" = 'demo'
WHERE "id" = 'b0000000-0000-4000-8000-000000000001'::uuid
  AND NOT EXISTS (
    SELECT 1 FROM "Gym" g2 WHERE g2."slug" = 'demo' AND g2."id" <> 'b0000000-0000-4000-8000-000000000001'::uuid
  );

CREATE UNIQUE INDEX IF NOT EXISTS "Gym_slug_key" ON "Gym"("slug");
CREATE UNIQUE INDEX IF NOT EXISTS "Gym_subdomain_key" ON "Gym"("subdomain");
CREATE UNIQUE INDEX IF NOT EXISTS "Gym_id_accountId_key" ON "Gym"("id", "accountId");
CREATE INDEX IF NOT EXISTS "Gym_isDemo_idx" ON "Gym"("isDemo");

-- 5. Extend User with Super Admin platform flag
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "isSuperAdmin" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "User_isSuperAdmin_idx" ON "User"("isSuperAdmin");

-- 6. Gym-scoped AccountMembership with cross-account FK protection
ALTER TABLE "AccountMembership"
  ADD COLUMN IF NOT EXISTS "gymId" UUID;

CREATE INDEX IF NOT EXISTS "AccountMembership_gymId_idx" ON "AccountMembership"("gymId");
CREATE INDEX IF NOT EXISTS "AccountMembership_userId_gymId_idx" ON "AccountMembership"("userId", "gymId");
CREATE INDEX IF NOT EXISTS "AccountMembership_gymId_role_idx" ON "AccountMembership"("gymId", "role");

ALTER TABLE "AccountMembership"
  DROP CONSTRAINT IF EXISTS "AccountMembership_gymId_fkey",
  ADD CONSTRAINT "AccountMembership_gymId_fkey"
  FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AccountMembership"
  DROP CONSTRAINT IF EXISTS "AccountMembership_gymId_accountId_fkey",
  ADD CONSTRAINT "AccountMembership_gymId_accountId_fkey"
  FOREIGN KEY ("gymId", "accountId") REFERENCES "Gym"("id", "accountId") ON DELETE CASCADE ON UPDATE CASCADE;

-- 7. Canonical RBAC permission catalog
CREATE TABLE IF NOT EXISTS "RbacRolePermission" (
  "id" TEXT NOT NULL,
  "role" "AccountMemberRole" NOT NULL,
  "permission" TEXT NOT NULL,
  "description" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "RbacRolePermission_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "RbacRolePermission_role_permission_key" ON "RbacRolePermission"("role", "permission");
CREATE INDEX IF NOT EXISTS "RbacRolePermission_role_idx" ON "RbacRolePermission"("role");

-- 8. Tenant-scoped unique keys on Member, Plan, Bill to support composite gymId FKs & per-gym member codes
ALTER TABLE "Member"
  ADD COLUMN IF NOT EXISTS "externalCode" TEXT;

UPDATE "Member"
SET "externalCode" = "id"
WHERE "externalCode" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "Member_gymId_externalCode_key" ON "Member"("gymId", "externalCode");
CREATE UNIQUE INDEX IF NOT EXISTS "Member_id_gymId_key" ON "Member"("id", "gymId");
CREATE UNIQUE INDEX IF NOT EXISTS "Plan_id_gymId_key" ON "Plan"("id", "gymId");
CREATE UNIQUE INDEX IF NOT EXISTS "Bill_id_gymId_key" ON "Bill"("id", "gymId");

-- Composite tenant-boundary foreign keys (MATCH SIMPLE allows nullable planId while blocking cross-gym refs)
ALTER TABLE "Membership"
  DROP CONSTRAINT IF EXISTS "Membership_memberId_gymId_fkey",
  ADD CONSTRAINT "Membership_memberId_gymId_fkey"
  FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Membership"
  DROP CONSTRAINT IF EXISTS "Membership_planId_gymId_fkey",
  ADD CONSTRAINT "Membership_planId_gymId_fkey"
  FOREIGN KEY ("planId", "gymId") REFERENCES "Plan"("id", "gymId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Payment"
  DROP CONSTRAINT IF EXISTS "Payment_memberId_gymId_fkey",
  ADD CONSTRAINT "Payment_memberId_gymId_fkey"
  FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Payment"
  DROP CONSTRAINT IF EXISTS "Payment_planId_gymId_fkey",
  ADD CONSTRAINT "Payment_planId_gymId_fkey"
  FOREIGN KEY ("planId", "gymId") REFERENCES "Plan"("id", "gymId") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Bill"
  DROP CONSTRAINT IF EXISTS "Bill_memberId_gymId_fkey",
  ADD CONSTRAINT "Bill_memberId_gymId_fkey"
  FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Attendance"
  DROP CONSTRAINT IF EXISTS "Attendance_memberId_gymId_fkey",
  ADD CONSTRAINT "Attendance_memberId_gymId_fkey"
  FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Workout"
  DROP CONSTRAINT IF EXISTS "Workout_memberId_gymId_fkey",
  ADD CONSTRAINT "Workout_memberId_gymId_fkey"
  FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DietPlanAssignment"
  DROP CONSTRAINT IF EXISTS "DietPlanAssignment_memberId_gymId_fkey",
  ADD CONSTRAINT "DietPlanAssignment_memberId_gymId_fkey"
  FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TrainerClient"
  DROP CONSTRAINT IF EXISTS "TrainerClient_memberId_gymId_fkey",
  ADD CONSTRAINT "TrainerClient_memberId_gymId_fkey"
  FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TrainerCommission"
  DROP CONSTRAINT IF EXISTS "TrainerCommission_memberId_gymId_fkey",
  ADD CONSTRAINT "TrainerCommission_memberId_gymId_fkey"
  FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE CASCADE ON UPDATE CASCADE;
