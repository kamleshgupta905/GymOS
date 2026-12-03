/**
 * MEMBER STATUS QUERIES
 *
 * Centralized queries that determine member status based on membership validity.
 * BUSINESS RULE: A member is ACTIVE if they have a valid membership (startDate <= today <= endDate)
 *
 * IMPORTANT: endDate is the LAST day of membership (inclusive)
 * Example: endDate = April 14 means member is active through April 14, expires on April 15
 */

import { Prisma } from "@prisma/client";
import { todayIST } from "../date-only";

/**
 * Get WHERE clause for members with valid memberships (effectively ACTIVE)
 * Use this instead of { status: "ACTIVE" }
 *
 * Valid = startDate <= today <= endDate (member still has days remaining)
 */
export function getActiveMembersWhere(
  additionalWhere?: Prisma.MemberWhereInput,
): Prisma.MemberWhereInput {
  const today = todayIST();
  return {
    AND: [
      additionalWhere ?? {},
      { deletedAt: null },
      {
        Membership: {
          some: { startDate: { lte: today }, endDate: { gte: today } },
        },
      },
    ],
  };
}

/** Membership endDate is inclusive; an end date before today is expired. */
export function getExpiredMembersWhere(
  additionalWhere?: Prisma.MemberWhereInput,
): Prisma.MemberWhereInput {
  const today = todayIST();
  return {
    AND: [
      additionalWhere ?? {},
      { deletedAt: null },
      {
        OR: [
          { Membership: { none: {} } },
          { Membership: { every: { endDate: { lt: today } } } },
        ],
      },
    ],
  };
}

/**
 * Count active members (those with valid memberships)
 */
export async function countActiveMembers(
  prisma: Pick<import("@prisma/client").PrismaClient, "member">,
  additionalWhere?: Prisma.MemberWhereInput,
): Promise<number> {
  return prisma.member.count({
    where: getActiveMembersWhere(additionalWhere),
  });
}

/**
 * Count expired members (those without valid memberships)
 */
export async function countExpiredMembers(
  prisma: Pick<import("@prisma/client").PrismaClient, "member">,
  additionalWhere?: Prisma.MemberWhereInput,
): Promise<number> {
  return prisma.member.count({
    where: getExpiredMembersWhere(additionalWhere),
  });
}
