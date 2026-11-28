-- YouPI-PG Member Payment Transactions & Webhook Reconciliation
DO $$ BEGIN
  CREATE TYPE "PaymentTransactionStatus" AS ENUM (
    'PENDING',
    'OBSERVED_SUCCESS',
    'VERIFIED',
    'FAILED',
    'EXPIRED'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "PaymentTransaction" (
  "id" TEXT NOT NULL,
  "gymId" UUID NOT NULL,
  "orderId" TEXT NOT NULL,
  "memberId" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "amount" DECIMAL(10, 2) NOT NULL,
  "status" "PaymentTransactionStatus" NOT NULL DEFAULT 'PENDING',
  "utrNumber" TEXT,
  "rawPayload" JSONB,
  "youpiPaymentId" TEXT,
  "checkoutUrl" TEXT,
  "customerName" TEXT,
  "customerPhone" TEXT,
  "createdByUserId" TEXT,
  "verifiedByUserId" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "appliedPaymentId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "PaymentTransaction_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PaymentTransaction_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PaymentTransaction_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PaymentTransaction_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PaymentTransaction_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "PaymentTransaction_verifiedByUserId_fkey" FOREIGN KEY ("verifiedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "PaymentTransaction_orderId_key"
  ON "PaymentTransaction"("orderId");
CREATE UNIQUE INDEX IF NOT EXISTS "PaymentTransaction_utrNumber_key"
  ON "PaymentTransaction"("utrNumber");
CREATE UNIQUE INDEX IF NOT EXISTS "PaymentTransaction_appliedPaymentId_key"
  ON "PaymentTransaction"("appliedPaymentId");
CREATE INDEX IF NOT EXISTS "PaymentTransaction_gymId_status_createdAt_idx"
  ON "PaymentTransaction"("gymId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "PaymentTransaction_memberId_createdAt_idx"
  ON "PaymentTransaction"("memberId", "createdAt");
CREATE INDEX IF NOT EXISTS "PaymentTransaction_youpiPaymentId_idx"
  ON "PaymentTransaction"("youpiPaymentId");
