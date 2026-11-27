-- GymOS Phase D4-D9 Migration: Lifecycle idempotency & single-active-subscription constraints.
-- Rollback note: Drop added partial unique indexes, AuditLog entity index, and StaffNotification.dedupeKey column.

ALTER TYPE "StaffNotificationType" ADD VALUE IF NOT EXISTS 'WELCOME';
ALTER TYPE "StaffNotificationType" ADD VALUE IF NOT EXISTS 'TRIAL_STARTED';
ALTER TYPE "StaffNotificationType" ADD VALUE IF NOT EXISTS 'SUBSCRIPTION_SELECTED';
ALTER TYPE "StaffNotificationType" ADD VALUE IF NOT EXISTS 'SUBSCRIPTION_EXPIRING';

ALTER TABLE "StaffNotification"
  ADD COLUMN IF NOT EXISTS "dedupeKey" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "StaffNotification_dedupeKey_key"
  ON "StaffNotification"("dedupeKey");

CREATE UNIQUE INDEX IF NOT EXISTS "SaasSubscription_one_active_per_account_idx"
  ON "SaasSubscription"("accountId")
  WHERE "status" = 'ACTIVE';

CREATE UNIQUE INDEX IF NOT EXISTS "SaasSubscription_one_trial_per_account_idx"
  ON "SaasSubscription"("accountId")
  WHERE "status" = 'TRIAL';

CREATE INDEX IF NOT EXISTS "AuditLog_entityType_createdAt_idx"
  ON "AuditLog"("entityType", "createdAt");

ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "termsAcceptedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "termsVersion" TEXT,
  ADD COLUMN IF NOT EXISTS "privacyVersion" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "SaasUpiPayment_screenshotStorageKey_key"
  ON "SaasUpiPayment"("screenshotStorageKey");
