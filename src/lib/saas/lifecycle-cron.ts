/**
 * GymOS Phase D9: Automated Trial & Subscription Lifecycle Cron Engine.
 *
 * Uses PostgreSQL `NOW()` as authoritative clock so application clocks cannot drift expiry decisions.
 * Every transition and notification is strictly idempotent (`StaffNotification.dedupeKey` unique index).
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "@/lib/prisma";
import { emitSaasLifecycleNotification } from "./notifications";
import { sendSaasExpiryWhatsAppReminder } from "./whatsapp-expiry-reminder";

export type SaasLifecycleSyncResult = {
  dbNow: string;
  trialsExpired: number;
  trialExpiringAlerts: number;
  subscriptionsExpired: number;
  subscriptionExpiringAlerts: number;
};

export async function runSaasLifecycleSync(
  prismaClient: PrismaClient = defaultPrisma,
): Promise<SaasLifecycleSyncResult> {
  const clockRows = await prismaClient.$queryRaw<Array<{ dbNow: Date }>>(
    Prisma.sql`SELECT NOW() AS "dbNow"`,
  );
  const dbNow = new Date(clockRows[0].dbNow);
  const in24Hours = new Date(dbNow.getTime() + 24 * 3600_000);
  const in3Days = new Date(dbNow.getTime() + 3 * 24 * 3600_000);

  let trialsExpired = 0;
  let trialExpiringAlerts = 0;
  let subscriptionsExpired = 0;
  let subscriptionExpiringAlerts = 0;

  // 1. Expire overdue trials cleanly
  const lapsedTrialAccounts = await prismaClient.account.findMany({
    where: {
      status: "TRIAL",
      trialExpiresAt: { not: null, lte: dbNow },
    },
    select: {
      id: true,
      name: true,
      trialExpiresAt: true,
    },
  });

  for (const acc of lapsedTrialAccounts) {
    const expiredCount = await prismaClient.$transaction(async (tx) => {
      const updated = await tx.account.updateMany({
        where: {
          id: acc.id,
          status: "TRIAL",
          trialExpiresAt: { not: null, lte: dbNow },
        },
        data: { status: "EXPIRED" },
      });

      if (updated.count === 0) return 0;

      await tx.saasSubscription.updateMany({
        where: { accountId: acc.id, status: "TRIAL" },
        data: { status: "EXPIRED" },
      });

      return updated.count;
    });

    if (expiredCount > 0) {
      trialsExpired += expiredCount;
      await emitSaasLifecycleNotification({
        prismaClient,
        accountId: acc.id,
        type: "TRIAL_EXPIRED",
        dedupeKey: `trial_expired:${acc.id}:${acc.trialExpiresAt?.toISOString().slice(0, 13) ?? "none"}`,
        title: "48-Hour Trial Expired — Upgrade to Pro (₹3,499)",
        body: `Your 48-hour GymOS pass for ${acc.name} has ended. Complete YouPI-PG UPI payment for Pro Multi-Branch (₹3,499/mo) to resume member writes and billing.`,
        actionUrl: "/dashboard/billing?plan=pro-monthly",
      });
      await sendSaasExpiryWhatsAppReminder({
        prismaClient,
        accountId: acc.id,
        accountName: acc.name,
        expiredPlanName: "48-Hour Pro Trial Pass",
        was48HourPass: true,
      });
    }
  }

  // 2. Warn trials expiring within 24 hours
  const soonExpiringTrials = await prismaClient.account.findMany({
    where: {
      status: "TRIAL",
      trialExpiresAt: { gt: dbNow, lte: in24Hours },
    },
    select: {
      id: true,
      name: true,
      trialExpiresAt: true,
    },
  });

  for (const acc of soonExpiringTrials) {
    const res = await emitSaasLifecycleNotification({
      prismaClient,
      accountId: acc.id,
      type: "TRIAL_EXPIRING",
      dedupeKey: `trial_expiring_24h:${acc.id}:${acc.trialExpiresAt?.toISOString().slice(0, 13) ?? "none"}`,
      title: "GymOS Trial Ending Soon",
      body: `Your 48-hour trial for ${acc.name} expires on ${acc.trialExpiresAt?.toISOString() ?? "soon"}. Select a commercial plan in SaaS Billing to keep write access uninterrupted.`,
      actionUrl: "/dashboard/billing",
    });
    trialExpiringAlerts += res.createdCount;
  }

  // 3. Expire lapsed active commercial subscriptions
  const lapsedSubs = await prismaClient.saasSubscription.findMany({
    where: {
      status: "ACTIVE",
      currentPeriodEnd: { not: null, lte: dbNow },
    },
    select: {
      id: true,
      accountId: true,
      currentPeriodEnd: true,
      Account: { select: { name: true } },
      SaasPlan: { select: { slug: true, name: true, billingCycleDays: true } },
    },
  });

  for (const sub of lapsedSubs) {
    const transitioned = await prismaClient.$transaction(async (tx) => {
      const updated = await tx.saasSubscription.updateMany({
        where: {
          id: sub.id,
          status: "ACTIVE",
          currentPeriodEnd: { not: null, lte: dbNow },
        },
        data: { status: "EXPIRED" },
      });

      if (updated.count === 0) return false;

      const remainingActive = await tx.saasSubscription.count({
        where: { accountId: sub.accountId, status: "ACTIVE" },
      });
      if (remainingActive === 0) {
        await tx.account.updateMany({
          where: { id: sub.accountId, status: "ACTIVE" },
          data: { status: "EXPIRED" },
        });
      }
      return true;
    });

    if (transitioned) {
      subscriptionsExpired += 1;
      const was48HourPass =
        sub.SaasPlan.billingCycleDays === 2 || sub.SaasPlan.slug === "trial-pass-48h";
      await emitSaasLifecycleNotification({
        prismaClient,
        accountId: sub.accountId,
        type: "SYSTEM",
        dedupeKey: `sub_expired:${sub.id}`,
        title: was48HourPass
          ? "48-Hour Pass Expired — Pay Pro (₹3,499)"
          : "Subscription Expired",
        body: was48HourPass
          ? `Your 48-hour ₹1 pass (${sub.SaasPlan.name}) ended. Pay Pro Multi-Branch (₹3,499/mo) via YouPI-PG in SaaS Billing to restore workspace write access.`
          : `Your ${sub.SaasPlan.name} plan expired. Renew via UPI in SaaS Billing to restore workspace write access.`,
        actionUrl: "/dashboard/billing?plan=pro-monthly",
      });
      await sendSaasExpiryWhatsAppReminder({
        prismaClient,
        accountId: sub.accountId,
        accountName: sub.Account?.name ?? null,
        expiredPlanName: sub.SaasPlan.name,
        was48HourPass,
      });
    }
  }

  // 4. Warn active subscriptions expiring within 3 days
  const renewingSoonSubs = await prismaClient.saasSubscription.findMany({
    where: {
      status: "ACTIVE",
      currentPeriodEnd: { gt: dbNow, lte: in3Days },
    },
    select: {
      id: true,
      accountId: true,
      currentPeriodEnd: true,
      Account: { select: { name: true } },
      SaasPlan: { select: { slug: true, name: true, billingCycleDays: true } },
    },
  });

  for (const sub of renewingSoonSubs) {
    const res = await emitSaasLifecycleNotification({
      prismaClient,
      accountId: sub.accountId,
      type: "SUBSCRIPTION_EXPIRING",
      dedupeKey: `sub_expiring_3d:${sub.id}:${sub.currentPeriodEnd?.toISOString().slice(0, 10) ?? "none"}`,
      title: "Subscription Renewal Upcoming",
      body: `Your ${sub.SaasPlan.name} subscription ends on ${sub.currentPeriodEnd?.toISOString().slice(0, 10) ?? "soon"}. Renew early via UPI to carry remaining days forward seamlessly.`,
      actionUrl: "/dashboard/billing",
    });
    subscriptionExpiringAlerts += res.createdCount;
  }

  return {
    dbNow: dbNow.toISOString(),
    trialsExpired,
    trialExpiringAlerts,
    subscriptionsExpired,
    subscriptionExpiringAlerts,
  };
}
