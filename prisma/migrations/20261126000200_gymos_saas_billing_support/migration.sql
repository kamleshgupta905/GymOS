-- GymOS Phase 2 Migration 2: SaaS Subscription Plans, Subscriptions, Manual UPI Payments, and Support Tickets.
-- Strictly separate from gym-member Payment / Bill tables.
-- Rollback note: DROP TABLE "SupportTicket", "SaasUpiPayment", "SaasSubscription", "SaasPlan" and their enums.

DO $$ BEGIN
  CREATE TYPE "SaasSubscriptionStatus" AS ENUM ('TRIAL', 'PENDING_VERIFICATION', 'ACTIVE', 'EXPIRED', 'CANCELLED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "SaasUpiPaymentStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "SupportTicketStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "SaasPlan" (
  "id" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "priceInr" DECIMAL(10, 2) NOT NULL,
  "billingCycleDays" INTEGER NOT NULL DEFAULT 30,
  "maxMembers" INTEGER,
  "maxLocations" INTEGER,
  "features" JSONB,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SaasPlan_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasPlan_price_non_negative" CHECK ("priceInr" >= 0),
  CONSTRAINT "SaasPlan_cycle_positive" CHECK ("billingCycleDays" > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "SaasPlan_slug_key" ON "SaasPlan"("slug");
CREATE INDEX IF NOT EXISTS "SaasPlan_isActive_sortOrder_idx" ON "SaasPlan"("isActive", "sortOrder");

CREATE TABLE IF NOT EXISTS "SaasSubscription" (
  "id" TEXT NOT NULL,
  "accountId" UUID NOT NULL,
  "planId" TEXT NOT NULL,
  "status" "SaasSubscriptionStatus" NOT NULL DEFAULT 'TRIAL',
  "currentPeriodStart" TIMESTAMP(3),
  "currentPeriodEnd" TIMESTAMP(3),
  "activatedByPaymentId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SaasSubscription_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasSubscription_active_dates_check" CHECK (
    "status" <> 'ACTIVE'
    OR ("currentPeriodStart" IS NOT NULL AND "currentPeriodEnd" IS NOT NULL AND "currentPeriodEnd" > "currentPeriodStart")
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "SaasSubscription_activatedByPaymentId_key" ON "SaasSubscription"("activatedByPaymentId");
CREATE INDEX IF NOT EXISTS "SaasSubscription_accountId_status_idx" ON "SaasSubscription"("accountId", "status");
CREATE INDEX IF NOT EXISTS "SaasSubscription_currentPeriodEnd_idx" ON "SaasSubscription"("currentPeriodEnd");

ALTER TABLE "SaasSubscription"
  DROP CONSTRAINT IF EXISTS "SaasSubscription_accountId_fkey",
  ADD CONSTRAINT "SaasSubscription_accountId_fkey"
  FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SaasSubscription"
  DROP CONSTRAINT IF EXISTS "SaasSubscription_planId_fkey",
  ADD CONSTRAINT "SaasSubscription_planId_fkey"
  FOREIGN KEY ("planId") REFERENCES "SaasPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "SaasUpiPayment" (
  "id" TEXT NOT NULL,
  "accountId" UUID NOT NULL,
  "planId" TEXT NOT NULL,
  "subscriptionId" TEXT,
  "submittedByUserId" TEXT,
  "amountInr" DECIMAL(10, 2) NOT NULL,
  "upiVpa" TEXT NOT NULL,
  "utrNumber" TEXT NOT NULL,
  "payerName" TEXT,
  "screenshotStorageKey" TEXT,
  "status" "SaasUpiPaymentStatus" NOT NULL DEFAULT 'PENDING',
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "verifiedAt" TIMESTAMP(3),
  "verifiedByUserId" TEXT,
  "rejectionReason" TEXT,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SaasUpiPayment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasUpiPayment_amount_positive" CHECK ("amountInr" > 0),
  CONSTRAINT "SaasUpiPayment_verified_requires_verifier" CHECK (
    "status" <> 'VERIFIED'
    OR ("verifiedAt" IS NOT NULL AND "verifiedByUserId" IS NOT NULL)
  ),
  CONSTRAINT "SaasUpiPayment_rejected_requires_reason" CHECK (
    "status" <> 'REJECTED'
    OR (
      "verifiedAt" IS NOT NULL
      AND "verifiedByUserId" IS NOT NULL
      AND "rejectionReason" IS NOT NULL
      AND length(trim("rejectionReason")) > 0
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "SaasUpiPayment_utrNumber_key" ON "SaasUpiPayment"("utrNumber");
CREATE INDEX IF NOT EXISTS "SaasUpiPayment_accountId_status_idx" ON "SaasUpiPayment"("accountId", "status");
CREATE INDEX IF NOT EXISTS "SaasUpiPayment_status_submittedAt_idx" ON "SaasUpiPayment"("status", "submittedAt");
CREATE INDEX IF NOT EXISTS "SaasUpiPayment_verifiedByUserId_idx" ON "SaasUpiPayment"("verifiedByUserId");

ALTER TABLE "SaasUpiPayment"
  DROP CONSTRAINT IF EXISTS "SaasUpiPayment_accountId_fkey",
  ADD CONSTRAINT "SaasUpiPayment_accountId_fkey"
  FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SaasUpiPayment"
  DROP CONSTRAINT IF EXISTS "SaasUpiPayment_planId_fkey",
  ADD CONSTRAINT "SaasUpiPayment_planId_fkey"
  FOREIGN KEY ("planId") REFERENCES "SaasPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasUpiPayment"
  DROP CONSTRAINT IF EXISTS "SaasUpiPayment_subscriptionId_fkey",
  ADD CONSTRAINT "SaasUpiPayment_subscriptionId_fkey"
  FOREIGN KEY ("subscriptionId") REFERENCES "SaasSubscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SaasUpiPayment"
  DROP CONSTRAINT IF EXISTS "SaasUpiPayment_submittedByUserId_fkey",
  ADD CONSTRAINT "SaasUpiPayment_submittedByUserId_fkey"
  FOREIGN KEY ("submittedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SaasUpiPayment"
  DROP CONSTRAINT IF EXISTS "SaasUpiPayment_verifiedByUserId_fkey",
  ADD CONSTRAINT "SaasUpiPayment_verifiedByUserId_fkey"
  FOREIGN KEY ("verifiedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "SupportTicket" (
  "id" TEXT NOT NULL,
  "accountId" UUID NOT NULL,
  "gymId" UUID,
  "createdByUserId" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "status" "SupportTicketStatus" NOT NULL DEFAULT 'OPEN',
  "priority" "AdminTaskPriority" NOT NULL DEFAULT 'MEDIUM',
  "adminNotes" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "SupportTicket_accountId_status_idx" ON "SupportTicket"("accountId", "status");
CREATE INDEX IF NOT EXISTS "SupportTicket_gymId_idx" ON "SupportTicket"("gymId");
CREATE INDEX IF NOT EXISTS "SupportTicket_status_createdAt_idx" ON "SupportTicket"("status", "createdAt");

ALTER TABLE "SupportTicket"
  DROP CONSTRAINT IF EXISTS "SupportTicket_accountId_fkey",
  ADD CONSTRAINT "SupportTicket_accountId_fkey"
  FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SupportTicket"
  DROP CONSTRAINT IF EXISTS "SupportTicket_gymId_fkey",
  ADD CONSTRAINT "SupportTicket_gymId_fkey"
  FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SupportTicket"
  DROP CONSTRAINT IF EXISTS "SupportTicket_gymId_accountId_fkey",
  ADD CONSTRAINT "SupportTicket_gymId_accountId_fkey"
  FOREIGN KEY ("gymId", "accountId") REFERENCES "Gym"("id", "accountId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SupportTicket"
  DROP CONSTRAINT IF EXISTS "SupportTicket_createdByUserId_fkey",
  ADD CONSTRAINT "SupportTicket_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
