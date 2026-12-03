import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
if (process.env.GYMOS_DISPOSABLE_DB !== "1" || !process.env.DATABASE_URL?.includes("gymos_test")) throw new Error("Disposable database required");
const db = new PrismaClient();
try {
  await db.$queryRaw`SELECT id, "trialStartedAt", "trialExpiresAt" FROM "Account" LIMIT 1`;
  await assert.rejects(() => db.$queryRaw`SELECT name FROM "Member" LIMIT 1`);
  await assert.rejects(() => db.$queryRaw`SELECT "passwordHash" FROM "MemberIdentity" LIMIT 1`);
  await assert.rejects(() => db.$executeRaw`DELETE FROM "Account" WHERE false`);
  await db.$transaction(async (tx) => { await tx.$queryRaw`SELECT "gymId" FROM "WhatsAppConnection" FOR UPDATE`; });
  console.log("Scoped worker role checks passed: runtime locks allowed; member profiles, credentials and account deletes denied.");
} finally { await db.$disconnect(); }
