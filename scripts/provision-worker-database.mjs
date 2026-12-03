/** Production-only role provisioning through the reviewed build release, never an HTTP route. */
import { PrismaClient } from "@prisma/client";
export async function provisionWorkerDatabase(url) {
  const password = process.env.GYMOS_WORKER_DB_PASSWORD;
  if (!password) return;
  if (!/^[A-Za-z0-9_-]{48,100}$/.test(password))
    throw new Error("Invalid dedicated worker password format");
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    const roles =
      await db.$queryRaw`SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = 'gymos_messaging_worker'`;
    if (roles.some((r) => Object.values(r).some(Boolean)))
      throw new Error(
        "Existing worker role has unexpected administrative privileges",
      );
    if (!roles.length)
      await db.$executeRawUnsafe(
        "CREATE ROLE gymos_messaging_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS",
      );
    await db.$executeRawUnsafe(
      `ALTER ROLE gymos_messaging_worker LOGIN PASSWORD '${password}' CONNECTION LIMIT 8`,
    );
    const [database] = await db.$queryRaw`SELECT current_database() AS name`;
    await db.$executeRawUnsafe(
      `GRANT CONNECT ON DATABASE "${database.name.replaceAll('"', '""')}" TO gymos_messaging_worker`,
    );
    await db.$executeRawUnsafe(
      "GRANT USAGE ON SCHEMA public TO gymos_messaging_worker",
    );
    await db.$executeRawUnsafe(
      'GRANT SELECT (id, status, "isDemo", "trialStartedAt", "trialExpiresAt") ON "Account" TO gymos_messaging_worker',
    );
    await db.$executeRawUnsafe(
      'GRANT SELECT (id, "accountId") ON "Gym" TO gymos_messaging_worker',
    );
    await db.$executeRawUnsafe(
      'GRANT SELECT (id, "gymId", phone, "deletedAt") ON "Member" TO gymos_messaging_worker',
    );
    await db.$executeRawUnsafe(
      'GRANT SELECT ON "SaasSubscription", "SaasPlan", "MemberMessagingConsent", "WhatsAppConnection", "WhatsAppCampaign" TO gymos_messaging_worker',
    );
    await db.$executeRawUnsafe(
      'GRANT SELECT, UPDATE ON "WhatsAppSender", "OutboundWhatsAppMessage" TO gymos_messaging_worker',
    );
    await db.$executeRawUnsafe('GRANT UPDATE (enabled) ON "WhatsAppConnection" TO gymos_messaging_worker');
    await db.$executeRawUnsafe(
      'GRANT SELECT, INSERT, UPDATE ON "WhatsAppDailyQuota", "WorkerHeartbeat" TO gymos_messaging_worker',
    );
    await db.$executeRawUnsafe(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON "WhatsAppAuthKey" TO gymos_messaging_worker',
    );
    await db.$executeRawUnsafe(
      'GRANT SELECT, UPDATE ON "MemberNotification" TO gymos_messaging_worker',
    );
    await db.$executeRawUnsafe(
      'GRANT SELECT, DELETE ON "MemberPushDevice" TO gymos_messaging_worker',
    );
    console.log(
      "Dedicated messaging database role ready with scoped runtime grants.",
    );
  } finally {
    await db.$disconnect();
  }
}
