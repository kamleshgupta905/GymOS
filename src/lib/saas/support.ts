/**
 * GymOS Support Ticket Service (Phase D4/D5/D7).
 * Explicitly categorized as `SUPPORT` so expired or suspended workspaces can still contact support.
 */
import type { AdminTaskPriority, PrismaClient, SupportTicketStatus } from "@prisma/client";
import { prisma as defaultPrisma } from "@/lib/prisma";
import { getAccountMemberRole } from "@/lib/account-scope";

export async function listSupportTicketsForAccount(params: {
  accountId: string;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  return db.supportTicket.findMany({
    where: { accountId: params.accountId },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      Gym: { select: { id: true, name: true, slug: true } },
    },
  });
}

export async function createSupportTicketForAccount(params: {
  accountId: string;
  gymId?: string | null;
  actorUserId: string;
  subject: string;
  message: string;
  priority?: AdminTaskPriority;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  const role = await getAccountMemberRole(params.actorUserId, params.accountId, params.gymId);
  if (!role) {
    throw new Error("ACCESS_DENIED");
  }

  let validatedGymId: string | null = null;
  if (params.gymId) {
    const gym = await db.gym.findFirst({
      where: { id: params.gymId, accountId: params.accountId },
      select: { id: true },
    });
    if (!gym) {
      throw new Error("INVALID_GYM");
    }
    validatedGymId = gym.id;
  }

  return db.supportTicket.create({
    data: {
      accountId: params.accountId,
      gymId: validatedGymId,
      createdByUserId: params.actorUserId,
      subject: params.subject.trim(),
      message: params.message.trim(),
      priority: params.priority ?? "MEDIUM",
      status: "OPEN",
    },
  });
}

export async function updateSupportTicketBySuperAdmin(params: {
  ticketId: string;
  actorUserId: string;
  status: SupportTicketStatus;
  adminNotes?: string | null;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  const actor = await db.user.findUnique({
    where: { id: params.actorUserId },
    select: { id: true, isActive: true, isSuperAdmin: true },
  });
  if (!actor?.isActive || !actor.isSuperAdmin) {
    throw new Error("SUPER_ADMIN_REQUIRED");
  }

  return db.$transaction(async (tx) => {
    const existing = await tx.supportTicket.findUnique({
      where: { id: params.ticketId },
    });
    if (!existing) {
      throw new Error("NOT_FOUND");
    }

    const isResolved = params.status === "RESOLVED" || params.status === "CLOSED";
    const updated = await tx.supportTicket.update({
      where: { id: params.ticketId },
      data: {
        status: params.status,
        ...(params.adminNotes !== undefined
          ? { adminNotes: params.adminNotes?.trim() || null }
          : {}),
        resolvedAt: isResolved ? new Date() : null,
      },
    });

    await tx.auditLog.create({
      data: {
        userId: actor.id,
        gymId: existing.gymId,
        action: "platform_support_ticket_updated",
        entityType: "SupportTicket",
        entityId: existing.id,
        details: {
          accountId: existing.accountId,
          status: params.status,
        },
      },
    });

    return updated;
  });
}
