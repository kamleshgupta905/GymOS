-- CreateTable
CREATE TABLE "MemberPushDevice" (
    "id" TEXT NOT NULL,
    "gymId" UUID NOT NULL,
    "memberId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MemberPushDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MemberNotification" (
    "id" TEXT NOT NULL,
    "gymId" UUID NOT NULL,
    "memberId" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "pushStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MemberNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MemberPushDevice_endpoint_key" ON "MemberPushDevice"("endpoint");

-- CreateIndex
CREATE INDEX "MemberPushDevice_gymId_memberId_idx" ON "MemberPushDevice"("gymId", "memberId");

-- CreateIndex
CREATE INDEX "MemberNotification_gymId_memberId_createdAt_idx" ON "MemberNotification"("gymId", "memberId", "createdAt");

-- CreateIndex
CREATE INDEX "MemberNotification_pushStatus_createdAt_idx" ON "MemberNotification"("pushStatus", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MemberNotification_gymId_memberId_dedupeKey_key" ON "MemberNotification"("gymId", "memberId", "dedupeKey");

-- AddForeignKey
ALTER TABLE "MemberPushDevice" ADD CONSTRAINT "MemberPushDevice_memberId_gymId_fkey" FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemberNotification" ADD CONSTRAINT "MemberNotification_memberId_gymId_fkey" FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId") ON DELETE RESTRICT ON UPDATE CASCADE;
