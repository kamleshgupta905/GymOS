import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** A live free trial has the same messaging features; database time controls expiry. */
export const whatsAppAccountMaySend = Prisma.sql`
  a."isDemo" = false AND (
    (a.status = 'TRIAL' AND a."trialStartedAt" IS NOT NULL AND a."trialStartedAt" <= NOW() AND a."trialExpiresAt" IS NOT NULL AND a."trialExpiresAt" > NOW())
    OR (a.status = 'ACTIVE' AND EXISTS (
      SELECT 1 FROM "SaasSubscription" sub JOIN "SaasPlan" plan ON plan.id = sub."planId"
      WHERE sub."accountId" = a.id AND sub.status = 'ACTIVE' AND plan."priceInr" > 1
        AND plan.slug NOT IN ('trial-pass-48h', 'trial-pro-48h')
        AND sub."currentPeriodStart" IS NOT NULL AND sub."currentPeriodStart" <= NOW()
        AND sub."currentPeriodEnd" IS NOT NULL AND sub."currentPeriodEnd" > NOW()
    ))
    OR EXISTS (
      SELECT 1 FROM "AccountMembership" am
      JOIN "User" u ON u.id = am."userId"
      WHERE am."accountId" = a.id AND am."isActive" = true AND am.role = 'OWNER'
        AND u."isActive" = true AND u."isSuperAdmin" = true
    ))`;
export async function hasWhatsAppAccess(
  accountId: string,
  db: PrismaClient | Prisma.TransactionClient = prisma,
) {
  const rows = await db.$queryRaw<Array<{ allowed: boolean }>>`
    SELECT EXISTS(SELECT 1 FROM "Account" a WHERE a.id = ${accountId}::uuid AND (${whatsAppAccountMaySend})) AS allowed`;
  return rows[0]?.allowed === true;
}
