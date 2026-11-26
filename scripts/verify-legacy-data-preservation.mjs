#!/usr/bin/env node
/**
 * Legacy Data Count & Relationship Preservation Verifier for Phase 2 Migrations.
 * Uses raw SQL via PrismaClient so it runs safely BEFORE and AFTER Phase 2 migrations.
 *
 * Modes:
 *   node scripts/verify-legacy-data-preservation.mjs seed-legacy
 *   node scripts/verify-legacy-data-preservation.mjs snapshot <snapshot.json>
 *   node scripts/verify-legacy-data-preservation.mjs verify-post <snapshot.json>
 *   node scripts/verify-legacy-data-preservation.mjs verify-rollback <snapshot.json>
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { PrismaClient } from "@prisma/client";

const LEGACY_ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const LEGACY_GYM_ID = "22222222-2222-4222-8222-222222222222";
const LEGACY_USER_ID = "legacy-owner-user-1";
const LEGACY_PLAN_ID = "legacy-plan-1";
const LEGACY_MEMBER_ID = "MEM-LEGACY-001";

function assertSafeLocalDb() {
  const url = new URL(process.env.DATABASE_URL || "");
  const host = url.hostname.toLowerCase();
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (!isLocal && process.env.ALLOW_NONLOCAL_TEST_DB !== "true") {
    throw new Error(`Refusing non-local database host: ${host}`);
  }
}

async function collectCounts(prisma) {
  const tables = [
    "Account",
    "AccountMembership",
    "Gym",
    "User",
    "Plan",
    "Member",
    "Membership",
    "Payment",
    "Bill",
    "StaffNotification",
  ];
  const counts = {};
  for (const t of tables) {
    const rows = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS c FROM "${t}"`);
    counts[t] = Number(rows[0].c);
  }

  const fkOrphans = await prisma.$queryRawUnsafe(`
    SELECT
      (SELECT count(*)::int FROM "Gym" g LEFT JOIN "Account" a ON g."accountId" = a."id" WHERE a."id" IS NULL) AS orphan_gyms,
      (SELECT count(*)::int FROM "Member" m LEFT JOIN "Gym" g ON m."gymId" = g."id" WHERE g."id" IS NULL) AS orphan_members,
      (SELECT count(*)::int FROM "Membership" ms LEFT JOIN "Member" m ON ms."memberId" = m."id" AND ms."gymId" = m."gymId" WHERE m."id" IS NULL) AS orphan_memberships,
      (SELECT count(*)::int FROM "Payment" p LEFT JOIN "Member" m ON p."memberId" = m."id" AND p."gymId" = m."gymId" WHERE m."id" IS NULL) AS orphan_payments,
      (SELECT count(*)::int FROM "StaffNotification" sn LEFT JOIN "Gym" g ON sn."gymId" = g."id" WHERE g."id" IS NULL) AS orphan_notifs
  `);

  return { counts, fkOrphans: fkOrphans[0] };
}

async function seedLegacyFixture(prisma) {
  await prisma.$executeRawUnsafe(
    `INSERT INTO "Account" ("id", "name", "plan", "updatedAt")
     VALUES ($1::uuid, 'Legacy Customer Gym', 'PRO', NOW())
     ON CONFLICT ("id") DO NOTHING`,
    LEGACY_ACCOUNT_ID,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO "Gym" ("id", "accountId", "name", "publicBookSlug", "updatedAt")
     VALUES ($1::uuid, $2::uuid, 'Legacy Iron Fitness', 'legacy-iron', NOW())
     ON CONFLICT ("id") DO NOTHING`,
    LEGACY_GYM_ID,
    LEGACY_ACCOUNT_ID,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO "User" ("id", "accountId", "email", "contactNumber", "name", "role", "isActive", "mustChangePassword", "updatedAt")
     VALUES ($1, $2::uuid, 'legacy@example.com', '9111111111', 'Legacy Owner', 'ADMIN', true, false, NOW())
     ON CONFLICT ("id") DO NOTHING`,
    LEGACY_USER_ID,
    LEGACY_ACCOUNT_ID,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO "AccountMembership" ("id", "userId", "accountId", "role", "isActive", "updatedAt")
     VALUES ('legacy-am-1', $1, $2::uuid, 'OWNER', true, NOW())
     ON CONFLICT ("userId", "accountId") DO NOTHING`,
    LEGACY_USER_ID,
    LEGACY_ACCOUNT_ID,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO "Plan" ("id", "gymId", "name", "durationDays", "price", "updatedAt")
     VALUES ($1, $2::uuid, 'Legacy Monthly', 30, 1500.00, NOW())
     ON CONFLICT ("id") DO NOTHING`,
    LEGACY_PLAN_ID,
    LEGACY_GYM_ID,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO "Member" ("id", "gymId", "name", "phone", "status", "updatedAt")
     VALUES ($1, $2::uuid, 'Legacy Member', '9222222222', 'ACTIVE', NOW())
     ON CONFLICT ("id") DO NOTHING`,
    LEGACY_MEMBER_ID,
    LEGACY_GYM_ID,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO "Membership" ("id", "gymId", "memberId", "planId", "startDate", "endDate", "amount")
     VALUES ('legacy-ms-1', $1::uuid, $2, $3, CURRENT_DATE, CURRENT_DATE + 29, 1500.00)
     ON CONFLICT ("id") DO NOTHING`,
    LEGACY_GYM_ID,
    LEGACY_MEMBER_ID,
    LEGACY_PLAN_ID,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO "Payment" ("id", "gymId", "memberId", "amount", "method", "status", "receivedById", "receivedAt", "planId")
     VALUES ('legacy-pay-1', $1::uuid, $2, 1500.00, 'UPI', 'COMPLETED', $3, CURRENT_DATE, $4)
     ON CONFLICT ("id") DO NOTHING`,
    LEGACY_GYM_ID,
    LEGACY_MEMBER_ID,
    LEGACY_USER_ID,
    LEGACY_PLAN_ID,
  );
  await prisma.$executeRawUnsafe(
    `INSERT INTO "StaffNotification" ("id", "gymId", "userId", "title", "body")
     VALUES ('legacy-notif-1', $1::uuid, $2, 'Legacy Notice', 'Preserved across migration')
     ON CONFLICT ("id") DO NOTHING`,
    LEGACY_GYM_ID,
    LEGACY_USER_ID,
  );
}

async function main() {
  assertSafeLocalDb();
  const [mode, snapshotPath] = process.argv.slice(2);
  const prisma = new PrismaClient();

  try {
    if (mode === "seed-legacy") {
      await seedLegacyFixture(prisma);
      console.log("Seeded legacy pre-Phase-2 customer fixture.");
      return;
    }

    if (mode === "snapshot") {
      const snap = await collectCounts(prisma);
      fs.writeFileSync(snapshotPath, JSON.stringify(snap, null, 2));
      console.log("Captured pre-migration snapshot:", snap.counts);
      return;
    }

    if (mode === "verify-post") {
      const before = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
      const after = await collectCounts(prisma);

      for (const [table, count] of Object.entries(before.counts)) {
        assert.equal(
          after.counts[table],
          count,
          `Table ${table} row count changed across Phase 2 migration (${count} -> ${after.counts[table]})`,
        );
      }
      for (const [k, v] of Object.entries(after.fkOrphans)) {
        assert.equal(Number(v), 0, `Found orphan relationship ${k}=${v}`);
      }

      const legacyAccount = await prisma.$queryRawUnsafe(
        `SELECT "status"::text AS status, "isDemo" FROM "Account" WHERE "id" = $1::uuid`,
        LEGACY_ACCOUNT_ID,
      );
      assert.equal(legacyAccount[0]?.status, "ACTIVE", "Legacy account must stay ACTIVE");
      assert.equal(legacyAccount[0]?.isDemo, false);

      const legacyGym = await prisma.$queryRawUnsafe(
        `SELECT "slug" FROM "Gym" WHERE "id" = $1::uuid`,
        LEGACY_GYM_ID,
      );
      assert.equal(legacyGym[0]?.slug, "legacy-iron", "Legacy gym slug must backfill cleanly");

      const legacyMember = await prisma.$queryRawUnsafe(
        `SELECT "externalCode" FROM "Member" WHERE "id" = $1`,
        LEGACY_MEMBER_ID,
      );
      assert.equal(legacyMember[0]?.externalCode, LEGACY_MEMBER_ID);

      const legacyNotif = await prisma.$queryRawUnsafe(
        `SELECT "accountId"::text AS "accountId", "pushStatus"::text AS "pushStatus" FROM "StaffNotification" WHERE "id" = 'legacy-notif-1'`,
      );
      assert.equal(legacyNotif[0]?.accountId, LEGACY_ACCOUNT_ID);
      assert.equal(legacyNotif[0]?.pushStatus, "SKIPPED");

      console.log("Post-migration legacy counts, relationships, and backfills verified 100%.");
      return;
    }

    if (mode === "verify-rollback") {
      const before = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
      const restored = await collectCounts(prisma);
      assert.deepEqual(restored.counts, before.counts, "Restored DB counts must match pre-migration snapshot");
      console.log("Rollback pg_restore verified: exact row counts restored.", restored.counts);
      return;
    }

    throw new Error(`Unknown mode: ${mode}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
