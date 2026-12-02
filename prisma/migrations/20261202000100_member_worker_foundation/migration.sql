-- CreateEnum
CREATE TYPE "OutboundWhatsAppStatus" AS ENUM ('PENDING', 'SCHEDULED', 'PROCESSING', 'SUBMITTED', 'SENT', 'DELIVERED', 'FAILED', 'CANCELLED', 'EXPIRED', 'PAUSED', 'UNKNOWN');

-- CreateTable
CREATE TABLE "MemberIdentity" (
    "memberId" TEXT NOT NULL,
    "gymId" UUID NOT NULL,
    "passwordHash" TEXT,
    "tokenHash" TEXT,
    "tokenExpires" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MemberIdentity_pkey" PRIMARY KEY ("memberId")
);

-- CreateTable
CREATE TABLE "StaffBranchAssignment" (
    "membershipId" TEXT NOT NULL,
    "gymId" UUID NOT NULL,
    "accountId" UUID NOT NULL,

    CONSTRAINT "StaffBranchAssignment_pkey" PRIMARY KEY ("membershipId","gymId")
);

-- CreateTable
CREATE TABLE "WhatsAppSender" (
    "id" TEXT NOT NULL,
    "accountId" UUID NOT NULL,
    "phoneNumberId" TEXT NOT NULL,
    "encryptedToken" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "lastAttemptAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "leaseOwner" TEXT,

    CONSTRAINT "WhatsAppSender_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppConnection" (
    "gymId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "senderId" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "chargesApproved" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppConnection_pkey" PRIMARY KEY ("gymId")
);

-- CreateTable
CREATE TABLE "MemberMessagingConsent" (
    "gymId" UUID NOT NULL,
    "memberId" TEXT NOT NULL,
    "optedIn" BOOLEAN NOT NULL DEFAULT false,
    "source" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MemberMessagingConsent_pkey" PRIMARY KEY ("gymId","memberId")
);

-- CreateTable
CREATE TABLE "OutboundWhatsAppMessage" (
    "id" TEXT NOT NULL,
    "gymId" UUID NOT NULL,
    "memberId" TEXT NOT NULL,
    "campaignId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "templateName" TEXT NOT NULL,
    "languageCode" TEXT NOT NULL DEFAULT 'en',
    "parameters" JSONB NOT NULL,
    "status" "OutboundWhatsAppStatus" NOT NULL DEFAULT 'PENDING',
    "scheduledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "leaseUntil" TIMESTAMP(3),
    "claimToken" TEXT,
    "attemptedAt" TIMESTAMP(3),
    "providerMessageId" TEXT,
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutboundWhatsAppMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppDailyQuota" (
    "scopeKey" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "used" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "WhatsAppDailyQuota_pkey" PRIMARY KEY ("scopeKey","day")
);

-- CreateTable
CREATE TABLE "WorkerHeartbeat" (
    "id" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" TEXT NOT NULL,

    CONSTRAINT "WorkerHeartbeat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MemberIdentity_tokenHash_key" ON "MemberIdentity"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "MemberIdentity_memberId_gymId_key" ON "MemberIdentity"("memberId", "gymId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppSender_phoneNumberId_key" ON "WhatsAppSender"("phoneNumberId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppSender_id_accountId_key" ON "WhatsAppSender"("id", "accountId");

-- CreateIndex
CREATE UNIQUE INDEX "OutboundWhatsAppMessage_providerMessageId_key" ON "OutboundWhatsAppMessage"("providerMessageId");

-- CreateIndex
CREATE INDEX "OutboundWhatsAppMessage_status_scheduledAt_idx" ON "OutboundWhatsAppMessage"("status", "scheduledAt");

-- CreateIndex
CREATE INDEX "OutboundWhatsAppMessage_gymId_createdAt_idx" ON "OutboundWhatsAppMessage"("gymId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "OutboundWhatsAppMessage_gymId_idempotencyKey_key" ON "OutboundWhatsAppMessage"("gymId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "AccountMembership_id_accountId_key" ON "AccountMembership"("id", "accountId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppCampaign_id_gymId_key" ON "WhatsAppCampaign"("id", "gymId");

-- AddForeignKey
ALTER TABLE "MemberIdentity" ADD CONSTRAINT "MemberIdentity_memberId_gymId_fkey" FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffBranchAssignment" ADD CONSTRAINT "StaffBranchAssignment_membershipId_accountId_fkey" FOREIGN KEY ("membershipId", "accountId") REFERENCES "AccountMembership"("id", "accountId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffBranchAssignment" ADD CONSTRAINT "StaffBranchAssignment_gymId_accountId_fkey" FOREIGN KEY ("gymId", "accountId") REFERENCES "Gym"("id", "accountId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppConnection" ADD CONSTRAINT "WhatsAppConnection_gymId_accountId_fkey" FOREIGN KEY ("gymId", "accountId") REFERENCES "Gym"("id", "accountId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppConnection" ADD CONSTRAINT "WhatsAppConnection_senderId_accountId_fkey" FOREIGN KEY ("senderId", "accountId") REFERENCES "WhatsAppSender"("id", "accountId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemberMessagingConsent" ADD CONSTRAINT "MemberMessagingConsent_memberId_gymId_fkey" FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundWhatsAppMessage" ADD CONSTRAINT "OutboundWhatsAppMessage_memberId_gymId_fkey" FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundWhatsAppMessage" ADD CONSTRAINT "OutboundWhatsAppMessage_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "WhatsAppConnection"("gymId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundWhatsAppMessage" ADD CONSTRAINT "OutboundWhatsAppMessage_campaignId_gymId_fkey" FOREIGN KEY ("campaignId", "gymId") REFERENCES "WhatsAppCampaign"("id", "gymId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The operational hard cap also applies to direct SQL writes.
ALTER TABLE "WhatsAppDailyQuota" ADD CONSTRAINT "WhatsAppDailyQuota_hard_cap" CHECK ("used" BETWEEN 0 AND 45);
