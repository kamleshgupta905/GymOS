/** Simulate Supabase's public default grants only in an explicitly disposable PostgreSQL. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
if (process.env.GYMOS_DISPOSABLE_DB !== "1" || !process.env.DATABASE_URL?.includes("gymos_test")) throw new Error("Disposable database required");
const db = new PrismaClient();
try {
  await db.$executeRawUnsafe(`DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  END $$`);
  await db.$executeRawUnsafe('GRANT ALL ON "Account", "MemberIdentity", "WhatsAppAuthKey", "OutboundWhatsAppMessage" TO anon, authenticated');
  await db.$executeRawUnsafe('GRANT SELECT ("passwordHash") ON "MemberIdentity" TO anon');
  await db.$executeRawUnsafe('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated');
  const countBefore = await db.account.count();
  const foreignKeys = await db.$queryRaw`SELECT count(*)::int AS count FROM pg_constraint WHERE contype = 'f'`;
  const migration = readFileSync(new URL('../prisma/migrations/20261202000500_private_application_tables/migration.sql', import.meta.url), 'utf8');
  await db.$executeRawUnsafe(migration);
  for (const role of ['anon', 'authenticated']) {
    for (const table of ['Account', 'MemberIdentity', 'WhatsAppAuthKey', 'OutboundWhatsAppMessage']) {
      const [row] = await db.$queryRaw`SELECT has_table_privilege(${role}, ${`public."${table}"`}, 'SELECT,INSERT,UPDATE,DELETE') AS allowed,
        has_any_column_privilege(${role}, ${`public."${table}"`}, 'SELECT,INSERT,UPDATE,REFERENCES') AS columns`;
      assert.equal(row.allowed, false);
      assert.equal(row.columns, false);
    }
  }
  await db.$executeRawUnsafe('CREATE TABLE public."PrivateDefaultGrantFixture" (id int)');
  try {
    const [row] = await db.$queryRaw`SELECT has_table_privilege('anon', 'public."PrivateDefaultGrantFixture"', 'SELECT,INSERT,UPDATE,DELETE') AS allowed`;
    assert.equal(row.allowed, false);
  } finally { await db.$executeRawUnsafe('DROP TABLE public."PrivateDefaultGrantFixture"'); }
  assert.equal(await db.account.count(), countBefore);
  assert.deepEqual(await db.$queryRaw`SELECT count(*)::int AS count FROM pg_constraint WHERE contype = 'f'`, foreignKeys);
  console.log('Private database grants passed: public table/column access denied, future defaults private, app-owner reads and all foreign keys preserved.');
} finally { await db.$disconnect(); }
