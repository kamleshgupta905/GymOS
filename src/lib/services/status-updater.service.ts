/**
 * STATUS UPDATER SERVICE
 * 
 * Real-time member status updates based on membership expiry.
 * Call this before displaying member data to ensure status is current.
 */

import { prisma } from "@/lib/prisma";
import { MemberStatus, Prisma } from "@prisma/client";
import { todayIST, compareDateIST, toDateOnlyIST } from "@/lib/date-only";
import { validateStateTransition } from "@/lib/state-machine";
import { createLogger } from "@/lib/logger";
import { getOperationalGymsForCron } from "@/lib/saas/cron-scope";

const logger = createLogger("status-updater");

type DbClient = Prisma.TransactionClient | typeof prisma;

/**
 * Check and update a single member's status if their membership has expired.
 * Returns true if status was updated.
 */
export async function updateMemberStatusIfExpired(
  memberId: string,
  gymId: string,
  db: DbClient = prisma
): Promise<boolean> {
  if (!gymId) {
    throw new Error("gymId is required to update member status");
  }

  const member = await db.member.findFirst({
    where: { id: memberId, gymId },
    include: {
      Membership: {
        orderBy: { endDate: "desc" },
        take: 1,
      },
    },
  });

  if (!member) {
    logger.warn("Member not found for status update", { memberId, gymId });
    return false;
  }

  if (member.status !== MemberStatus.ACTIVE) {
    return false;
  }

  const latestMembership = member.Membership[0];
  if (!latestMembership) {
    return false;
  }

  const today = todayIST();
  const membershipEndDate = toDateOnlyIST(latestMembership.endDate);

  if (compareDateIST(membershipEndDate, today) < 0) {
    const transition = validateStateTransition(member.status, MemberStatus.EXPIRED);
    
    if (transition.valid) {
      const updated = await db.member.updateMany({
        where: { id: memberId, gymId },
        data: { status: MemberStatus.EXPIRED },
      });

      if (updated.count > 0) {
        logger.info("Member status updated to EXPIRED", {
          memberId,
          gymId,
          memberName: member.name,
          membershipEndDate: membershipEndDate.toISOString(),
        });
        return true;
      }
    }
  }

  return false;
}

/**
 * Bulk update all members' statuses based on membership validity.
 * BUSINESS RULE: Status is derived from membership dates.
 * - Has valid membership (endDate > today) → ACTIVE (member still has days remaining)
 * - Has expired membership (endDate <= today) → EXPIRED (membership period ended)
 * 
 * IMPORTANT: endDate is the LAST day of membership (inclusive)
 * Example: endDate = April 14 means active through April 14, expires on April 15
 * 
 * Returns count of updated members.
 */
export type BulkStatusUpdateScope =
  | { gymId: string; allowGlobalCron?: never }
  | { allowGlobalCron: true; gymId?: never };

async function updateAllExpiredMemberStatusesForGym(gymId: string): Promise<number> {
  const today = todayIST();
  let updated = 0;

  // 1. Mark members with EXPIRED memberships as EXPIRED (endDate <= today)
  const expiredMemberships = await prisma.membership.findMany({
    where: { gymId, endDate: { lte: today } }, // Changed from lt to lte
    include: { Member: true },
  });

  for (const membership of expiredMemberships) {
    if (membership.Member.status === MemberStatus.ACTIVE) {
      const transition = validateStateTransition(
        membership.Member.status,
        MemberStatus.EXPIRED
      );

      if (transition.valid) {
        const res = await prisma.member.updateMany({
          where: { id: membership.memberId, gymId },
          data: { status: MemberStatus.EXPIRED },
        });
        updated += res.count;
      }
    }
  }

  // 2. Mark members with VALID memberships as ACTIVE (endDate > today)
  const validMemberships = await prisma.membership.findMany({
    where: { gymId, endDate: { gt: today } }, // Changed from gte to gt
    include: { Member: true },
  });

  for (const membership of validMemberships) {
    if (membership.Member.status === MemberStatus.EXPIRED) {
      const transition = validateStateTransition(
        membership.Member.status,
        MemberStatus.ACTIVE
      );

      if (transition.valid) {
        const res = await prisma.member.updateMany({
          where: { id: membership.memberId, gymId },
          data: { status: MemberStatus.ACTIVE },
        });
        updated += res.count;
      }
    }
  }

  logger.info("Bulk status update completed for gym", {
    gymId,
    expiredMemberships: expiredMemberships.length,
    validMemberships: validMemberships.length,
    updated,
  });

  return updated;
}

export async function updateAllExpiredMemberStatuses(
  scope: BulkStatusUpdateScope
): Promise<number> {
  if ("gymId" in scope && scope.gymId) {
    return updateAllExpiredMemberStatusesForGym(scope.gymId);
  }
  if (!("allowGlobalCron" in scope) || scope.allowGlobalCron !== true) {
    throw new Error("gymId or explicit allowGlobalCron: true is required");
  }

  const gyms = await getOperationalGymsForCron(prisma);
  let totalUpdated = 0;
  for (const gym of gyms) {
    totalUpdated += await updateAllExpiredMemberStatusesForGym(gym.id);
  }
  return totalUpdated;
}

/**
 * Get member with real-time status check.
 * Use this instead of direct prisma.member.findFirst when you need current status.
 */
export async function getMemberWithCurrentStatus(memberId: string, gymId: string) {
  if (!gymId) {
    throw new Error("gymId is required to fetch member status");
  }

  await updateMemberStatusIfExpired(memberId, gymId);

  return prisma.member.findFirst({
    where: { id: memberId, gymId },
    include: {
      Membership: {
        orderBy: { startDate: "desc" },
        take: 1,
      },
    },
  });
}
