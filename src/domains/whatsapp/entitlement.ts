import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** Payment verification activates subscriptions; trials and legacy free access cannot send. */
export const paidAccountMaySend = Prisma.sql`
  a.status = 'ACTIVE' AND a."isDemo" = false AND EXISTS (
    SELECT 1 FROM "SaasSubscription" sub JOIN "SaasPlan" plan ON plan.id = sub."planId"
    WHERE sub."accountId" = a.id AND sub.status = 'ACTIVE' AND plan."priceInr" > 1
      AND plan.slug NOT IN ('trial-pass-48h', 'trial-pro-48h')
      AND sub."currentPeriodStart" IS NOT NULL AND sub."currentPeriodStart" <= NOW()
      AND sub."currentPeriodEnd" IS NOT NULL AND sub."currentPeriodEnd" > NOW()
  )`;
export async function hasPaidWhatsApp(
  accountId: string,
  db: PrismaClient | Prisma.TransactionClient = prisma,
) {
  const rows = await db.$queryRaw<Array<{ allowed: boolean }>>`
    SELECT EXISTS(SELECT 1 FROM "Account" a WHERE a.id = ${accountId}::uuid AND (${paidAccountMaySend})) AS allowed`;
  return rows[0]?.allowed === true;
}
