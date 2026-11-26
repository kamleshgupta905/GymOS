-- GymOS Phase 2 Migration 3: Durable RateLimitBucket, PasswordResetToken tenant context, FCM tokens, and StaffNotification inbox/push fields.
-- Rollback note: Drop RateLimitBucket, FcmDeviceToken, and added columns/constraints on PasswordResetToken and StaffNotification.

-- 1. Durable PostgreSQL atomic rate-limit bucket
CREATE TABLE IF NOT EXISTS "RateLimitBucket" (
  "key" TEXT NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 1,
  "windowExpiresAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("key")
);

CREATE INDEX IF NOT EXISTS "RateLimitBucket_windowExpiresAt_idx" ON "RateLimitBucket"("windowExpiresAt");

-- 2. Extend PasswordResetToken with tenant/issuer context (tokens remain SHA-256 hashed, single-use, 15m TTL)
DO $$ BEGIN
  CREATE TYPE "PasswordRecoveryPurpose" AS ENUM ('ADMIN_RECOVERY', 'SUPER_ADMIN_RECOVERY', 'SELF_REQUEST');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "PasswordResetToken"
  ADD COLUMN IF NOT EXISTS "accountId" UUID,
  ADD COLUMN IF NOT EXISTS "gymId" UUID,
  ADD COLUMN IF NOT EXISTS "issuedByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "purpose" "PasswordRecoveryPurpose" NOT NULL DEFAULT 'ADMIN_RECOVERY';

CREATE INDEX IF NOT EXISTS "PasswordResetToken_accountId_idx" ON "PasswordResetToken"("accountId");
CREATE INDEX IF NOT EXISTS "PasswordResetToken_gymId_idx" ON "PasswordResetToken"("gymId");

ALTER TABLE "PasswordResetToken"
  DROP CONSTRAINT IF EXISTS "PasswordResetToken_accountId_fkey",
  ADD CONSTRAINT "PasswordResetToken_accountId_fkey"
  FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PasswordResetToken"
  DROP CONSTRAINT IF EXISTS "PasswordResetToken_gymId_fkey",
  ADD CONSTRAINT "PasswordResetToken_gymId_fkey"
  FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PasswordResetToken"
  DROP CONSTRAINT IF EXISTS "PasswordResetToken_gymId_accountId_fkey",
  ADD CONSTRAINT "PasswordResetToken_gymId_accountId_fkey"
  FOREIGN KEY ("gymId", "accountId") REFERENCES "Gym"("id", "accountId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PasswordResetToken"
  DROP CONSTRAINT IF EXISTS "PasswordResetToken_issuedByUserId_fkey",
  ADD CONSTRAINT "PasswordResetToken_issuedByUserId_fkey"
  FOREIGN KEY ("issuedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PasswordResetToken"
  DROP CONSTRAINT IF EXISTS "PasswordResetToken_gym_requires_account_check",
  ADD CONSTRAINT "PasswordResetToken_gym_requires_account_check"
  CHECK ("gymId" IS NULL OR "accountId" IS NOT NULL);

-- 3. FCM Android Push Device Tokens
DO $$ BEGIN
  CREATE TYPE "DevicePlatform" AS ENUM ('ANDROID', 'WEB');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "FcmDeviceToken" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "accountId" UUID,
  "gymId" UUID,
  "token" TEXT NOT NULL,
  "platform" "DevicePlatform" NOT NULL DEFAULT 'ANDROID',
  "deviceLabel" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "failureCount" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "FcmDeviceToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "FcmDeviceToken_token_key" ON "FcmDeviceToken"("token");
CREATE INDEX IF NOT EXISTS "FcmDeviceToken_userId_isActive_idx" ON "FcmDeviceToken"("userId", "isActive");
CREATE INDEX IF NOT EXISTS "FcmDeviceToken_accountId_idx" ON "FcmDeviceToken"("accountId");
CREATE INDEX IF NOT EXISTS "FcmDeviceToken_gymId_idx" ON "FcmDeviceToken"("gymId");

ALTER TABLE "FcmDeviceToken"
  DROP CONSTRAINT IF EXISTS "FcmDeviceToken_userId_fkey",
  ADD CONSTRAINT "FcmDeviceToken_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "FcmDeviceToken"
  DROP CONSTRAINT IF EXISTS "FcmDeviceToken_accountId_fkey",
  ADD CONSTRAINT "FcmDeviceToken_accountId_fkey"
  FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "FcmDeviceToken"
  DROP CONSTRAINT IF EXISTS "FcmDeviceToken_gymId_fkey",
  ADD CONSTRAINT "FcmDeviceToken_gymId_fkey"
  FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "FcmDeviceToken"
  DROP CONSTRAINT IF EXISTS "FcmDeviceToken_gymId_accountId_fkey",
  ADD CONSTRAINT "FcmDeviceToken_gymId_accountId_fkey"
  FOREIGN KEY ("gymId", "accountId") REFERENCES "Gym"("id", "accountId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "FcmDeviceToken"
  DROP CONSTRAINT IF EXISTS "FcmDeviceToken_gym_requires_account_check",
  ADD CONSTRAINT "FcmDeviceToken_gym_requires_account_check"
  CHECK ("gymId" IS NULL OR "accountId" IS NOT NULL);

-- 4. Extend StaffNotification for persistent in-app inbox + independent best-effort FCM status tracking
DO $$ BEGIN
  CREATE TYPE "StaffNotificationType" AS ENUM (
    'GENERAL',
    'TRIAL_EXPIRING',
    'TRIAL_EXPIRED',
    'SUBSCRIPTION_SUBMITTED',
    'SUBSCRIPTION_VERIFIED',
    'SUBSCRIPTION_REJECTED',
    'SYSTEM'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "PushDeliveryStatus" AS ENUM ('PENDING', 'SENT', 'PARTIAL_FAILED', 'FAILED', 'SKIPPED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "StaffNotification"
  ADD COLUMN IF NOT EXISTS "accountId" UUID,
  ADD COLUMN IF NOT EXISTS "type" "StaffNotificationType" NOT NULL DEFAULT 'GENERAL',
  ADD COLUMN IF NOT EXISTS "actionUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "metadata" JSONB,
  ADD COLUMN IF NOT EXISTS "pushStatus" "PushDeliveryStatus" NOT NULL DEFAULT 'SKIPPED',
  ADD COLUMN IF NOT EXISTS "pushAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "lastPushError" TEXT,
  ADD COLUMN IF NOT EXISTS "pushedAt" TIMESTAMP(3);

-- Backfill accountId from owning Gym
UPDATE "StaffNotification" sn
SET "accountId" = g."accountId"
FROM "Gym" g
WHERE sn."gymId" = g."id"
  AND sn."accountId" IS NULL;

CREATE INDEX IF NOT EXISTS "StaffNotification_accountId_createdAt_idx" ON "StaffNotification"("accountId", "createdAt");
CREATE INDEX IF NOT EXISTS "StaffNotification_pushStatus_idx" ON "StaffNotification"("pushStatus");

ALTER TABLE "StaffNotification"
  DROP CONSTRAINT IF EXISTS "StaffNotification_accountId_fkey",
  ADD CONSTRAINT "StaffNotification_accountId_fkey"
  FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "StaffNotification"
  DROP CONSTRAINT IF EXISTS "StaffNotification_gymId_accountId_fkey",
  ADD CONSTRAINT "StaffNotification_gymId_accountId_fkey"
  FOREIGN KEY ("gymId", "accountId") REFERENCES "Gym"("id", "accountId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "StaffNotification"
  DROP CONSTRAINT IF EXISTS "StaffNotification_gym_requires_account_check",
  ADD CONSTRAINT "StaffNotification_gym_requires_account_check"
  CHECK ("gymId" IS NULL OR "accountId" IS NOT NULL);
