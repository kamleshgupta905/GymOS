-- GymOS YouPI-PG Sandbox Integration (Additive, reversible):
-- Provider-neutral SaaS payment orders and append-only webhook/reconciliation events.
-- Preserves existing manual UPI/UTR (SaasUpiPayment) and gym-member Payment / Bill tables.

DO $$ BEGIN
  CREATE TYPE "SaasPaymentOrderStatus" AS ENUM (
    'CREATED',
    'PENDING',
    'OBSERVED_SUCCESS',
    'RECONCILIATION_REQUIRED',
    'RECONCILED',
    'VERIFIED',
    'FAILED',
    'EXPIRED',
    'CANCELLED',
    'REJECTED'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "SaasPaymentOrder" (
  "id" TEXT NOT NULL,
  "accountId" UUID NOT NULL,
  "planId" TEXT NOT NULL,
  "subscriptionId" TEXT,
  "createdByUserId" TEXT,
  "provider" TEXT NOT NULL DEFAULT 'YOUPI_PG',
  "isSandbox" BOOLEAN NOT NULL DEFAULT true,
  "status" "SaasPaymentOrderStatus" NOT NULL DEFAULT 'CREATED',
  "expectedAmountInr" DECIMAL(10, 2) NOT NULL,
  "expectedAmountPaise" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "receivingAccountRef" TEXT,
  "providerSessionId" TEXT,
  "providerMethod" TEXT,
  "utrReference" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "settlementState" TEXT NOT NULL DEFAULT 'NOT_RECONCILED',
  "checkoutUrl" TEXT,
  "expiresAt" TIMESTAMP(3),
  "lastEventAt" TIMESTAMP(3),
  "reconciledAt" TIMESTAMP(3),
  "reconciledByUserId" TEXT,
  "reconciliationNotes" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "verifiedByUserId" TEXT,
  "decisionReason" TEXT,
  "activatedSubscriptionId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SaasPaymentOrder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasPaymentOrder_amount_positive" CHECK ("expectedAmountInr" > 0 AND "expectedAmountPaise" > 0),
  CONSTRAINT "SaasPaymentOrder_currency_inr" CHECK ("currency" = 'INR'),
  CONSTRAINT "SaasPaymentOrder_provider_allowed" CHECK ("provider" IN ('YOUPI_PG')),
  CONSTRAINT "SaasPaymentOrder_reconciled_requires_actor" CHECK (
    "status" <> 'RECONCILED'
    OR ("reconciledAt" IS NOT NULL AND "reconciledByUserId" IS NOT NULL)
  ),
  CONSTRAINT "SaasPaymentOrder_verified_requires_reconciled_and_actor" CHECK (
    "status" <> 'VERIFIED'
    OR (
      "reconciledAt" IS NOT NULL
      AND "reconciledByUserId" IS NOT NULL
      AND "verifiedAt" IS NOT NULL
      AND "verifiedByUserId" IS NOT NULL
    )
  ),
  CONSTRAINT "SaasPaymentOrder_rejected_requires_reason" CHECK (
    "status" <> 'REJECTED'
    OR (
      "verifiedAt" IS NOT NULL
      AND "verifiedByUserId" IS NOT NULL
      AND "decisionReason" IS NOT NULL
      AND length(trim("decisionReason")) > 0
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "SaasPaymentOrder_idempotencyKey_key"
  ON "SaasPaymentOrder"("idempotencyKey");
CREATE UNIQUE INDEX IF NOT EXISTS "SaasPaymentOrder_activatedSubscriptionId_key"
  ON "SaasPaymentOrder"("activatedSubscriptionId");
CREATE UNIQUE INDEX IF NOT EXISTS "SaasPaymentOrder_provider_session_key"
  ON "SaasPaymentOrder"("provider", "providerSessionId")
  WHERE "providerSessionId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "SaasPaymentOrder_one_open_per_account_idx"
  ON "SaasPaymentOrder"("accountId")
  WHERE "status" IN ('CREATED', 'PENDING', 'OBSERVED_SUCCESS', 'RECONCILIATION_REQUIRED');
CREATE UNIQUE INDEX IF NOT EXISTS "SaasPaymentOrder_settled_utr_key"
  ON "SaasPaymentOrder"("utrReference")
  WHERE "utrReference" IS NOT NULL AND "status" IN ('RECONCILED', 'VERIFIED');
CREATE INDEX IF NOT EXISTS "SaasPaymentOrder_accountId_status_idx"
  ON "SaasPaymentOrder"("accountId", "status");
CREATE INDEX IF NOT EXISTS "SaasPaymentOrder_status_createdAt_idx"
  ON "SaasPaymentOrder"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "SaasPaymentOrder_utrReference_idx"
  ON "SaasPaymentOrder"("utrReference");

ALTER TABLE "SaasPaymentOrder"
  DROP CONSTRAINT IF EXISTS "SaasPaymentOrder_accountId_fkey",
  ADD CONSTRAINT "SaasPaymentOrder_accountId_fkey"
  FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SaasPaymentOrder"
  DROP CONSTRAINT IF EXISTS "SaasPaymentOrder_planId_fkey",
  ADD CONSTRAINT "SaasPaymentOrder_planId_fkey"
  FOREIGN KEY ("planId") REFERENCES "SaasPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SaasPaymentOrder"
  DROP CONSTRAINT IF EXISTS "SaasPaymentOrder_subscriptionId_fkey",
  ADD CONSTRAINT "SaasPaymentOrder_subscriptionId_fkey"
  FOREIGN KEY ("subscriptionId") REFERENCES "SaasSubscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SaasPaymentOrder"
  DROP CONSTRAINT IF EXISTS "SaasPaymentOrder_createdByUserId_fkey",
  ADD CONSTRAINT "SaasPaymentOrder_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SaasPaymentOrder"
  DROP CONSTRAINT IF EXISTS "SaasPaymentOrder_reconciledByUserId_fkey",
  ADD CONSTRAINT "SaasPaymentOrder_reconciledByUserId_fkey"
  FOREIGN KEY ("reconciledByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SaasPaymentOrder"
  DROP CONSTRAINT IF EXISTS "SaasPaymentOrder_verifiedByUserId_fkey",
  ADD CONSTRAINT "SaasPaymentOrder_verifiedByUserId_fkey"
  FOREIGN KEY ("verifiedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "SaasPaymentOrderEvent" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "accountId" UUID NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'YOUPI_PG',
  "deliveryId" TEXT,
  "eventType" TEXT NOT NULL,
  "fromStatus" "SaasPaymentOrderStatus",
  "toStatus" "SaasPaymentOrderStatus",
  "eventTimestamp" TIMESTAMP(3),
  "signatureVerified" BOOLEAN NOT NULL DEFAULT false,
  "actorUserId" TEXT,
  "reason" TEXT,
  "summaryJson" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SaasPaymentOrderEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SaasPaymentOrderEvent_deliveryId_key"
  ON "SaasPaymentOrderEvent"("deliveryId");
CREATE INDEX IF NOT EXISTS "SaasPaymentOrderEvent_orderId_createdAt_idx"
  ON "SaasPaymentOrderEvent"("orderId", "createdAt");
CREATE INDEX IF NOT EXISTS "SaasPaymentOrderEvent_accountId_createdAt_idx"
  ON "SaasPaymentOrderEvent"("accountId", "createdAt");

ALTER TABLE "SaasPaymentOrderEvent"
  DROP CONSTRAINT IF EXISTS "SaasPaymentOrderEvent_orderId_fkey",
  ADD CONSTRAINT "SaasPaymentOrderEvent_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "SaasPaymentOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SaasPaymentOrderEvent"
  DROP CONSTRAINT IF EXISTS "SaasPaymentOrderEvent_accountId_fkey",
  ADD CONSTRAINT "SaasPaymentOrderEvent_accountId_fkey"
  FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SaasPaymentOrderEvent"
  DROP CONSTRAINT IF EXISTS "SaasPaymentOrderEvent_actorUserId_fkey",
  ADD CONSTRAINT "SaasPaymentOrderEvent_actorUserId_fkey"
  FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
