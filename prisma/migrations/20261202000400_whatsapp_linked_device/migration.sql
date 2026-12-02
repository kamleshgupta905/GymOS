ALTER TABLE "WhatsAppSender"
  ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'META',
  ADD COLUMN "connectionStatus" TEXT NOT NULL DEFAULT 'DISCONNECTED',
  ADD COLUMN "linkedPhone" TEXT,
  ADD COLUMN "encryptedSession" TEXT,
  ADD COLUMN "encryptedQr" TEXT,
  ADD COLUMN "qrExpiresAt" TIMESTAMP(3),
  ADD COLUMN "sessionGeneration" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "sessionOwner" TEXT,
  ADD COLUMN "sessionLeaseUntil" TIMESTAMP(3),
  ADD COLUMN "lastError" TEXT,
  ADD COLUMN "riskAcceptedAt" TIMESTAMP(3),
  ADD COLUMN "riskAcceptedBy" TEXT;
CREATE UNIQUE INDEX "WhatsAppSender_linkedPhone_key" ON "WhatsAppSender"("linkedPhone");
ALTER TABLE "WhatsAppSender" ADD CONSTRAINT "WhatsAppSender_provider_check" CHECK ("provider" IN ('META', 'LINKED_DEVICE'));
ALTER TABLE "OutboundWhatsAppMessage" ADD COLUMN "messageBody" TEXT;
CREATE TABLE "WhatsAppAuthKey" (
  "senderId" TEXT NOT NULL, "category" TEXT NOT NULL, "keyId" TEXT NOT NULL, "encryptedValue" TEXT NOT NULL,
  CONSTRAINT "WhatsAppAuthKey_pkey" PRIMARY KEY ("senderId", "category", "keyId"),
  CONSTRAINT "WhatsAppAuthKey_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "WhatsAppSender"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
