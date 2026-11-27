/**
 * GymOS Phase D9 Foundation: Idempotent SaaS Lifecycle Notification Dispatcher & Email Abstraction.
 *
 * Security & Reliability invariants:
 * - Database-backed in-app notifications (`StaffNotification`) with unique `dedupeKey` to prevent duplicates
 *   on concurrent cron runs or retries.
 * - Optional email abstraction (`EmailDeliveryAdapter`) defaults to safe structured no-op (no paid email SaaS).
 * - Never includes raw tokens, secrets, passwords, or payment credentials in payloads.
 */
import { Prisma, type PrismaClient, type StaffNotificationType } from "@prisma/client";
import { prisma as defaultPrisma } from "@/lib/prisma";
import { createLogger } from "@/lib/logger";

const logger = createLogger("saas-notifications");

export interface EmailDeliveryAdapter {
  send(message: {
    to: string;
    subject: string;
    text: string;
    eventKey: string;
  }): Promise<{ delivered: boolean; provider: string }>;
}

const noopEmailAdapter: EmailDeliveryAdapter = {
  async send(message) {
    logger.info("Email notification skipped (no email provider configured)", {
      eventKey: message.eventKey,
    });
    return { delivered: false, provider: "disabled" };
  },
};

export type EmitLifecycleNotificationInput = {
  prismaClient?: PrismaClient | Prisma.TransactionClient;
  emailAdapter?: EmailDeliveryAdapter;
  accountId: string;
  gymId?: string | null;
  type: StaffNotificationType;
  dedupeKey: string;
  title: string;
  body: string;
  actionUrl?: string;
  metadata?: Prisma.InputJsonValue;
};

export type EmitLifecycleNotificationResult = {
  createdCount: number;
  deduplicatedCount: number;
};

export async function emitSaasLifecycleNotification(
  input: EmitLifecycleNotificationInput,
): Promise<EmitLifecycleNotificationResult> {
  const db = input.prismaClient ?? defaultPrisma;

  if (
    typeof db.gym?.findFirst !== "function" ||
    typeof db.accountMembership?.findMany !== "function" ||
    typeof db.staffNotification?.create !== "function"
  ) {
    return { createdCount: 0, deduplicatedCount: 0 };
  }

  let targetGymId = input.gymId ?? null;
  if (!targetGymId) {
    const firstGym = await db.gym.findFirst({
      where: { accountId: input.accountId },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    targetGymId = firstGym?.id ?? null;
  }

  if (!targetGymId) {
    return { createdCount: 0, deduplicatedCount: 0 };
  }

  // Notify active account OWNER(s) (fallback to Account.User admins if membership absent)
  const owners = await db.accountMembership.findMany({
    where: {
      accountId: input.accountId,
      role: "OWNER",
      isActive: true,
    },
    select: {
      userId: true,
      User: { select: { email: true, isActive: true } },
    },
  });

  const recipients = owners
    .filter((o) => o.User.isActive)
    .map((o) => ({ userId: o.userId, email: o.User.email }));

  if (recipients.length === 0) {
    const legacyAdmin = await db.user.findFirst({
      where: { accountId: input.accountId, isActive: true, role: "ADMIN" },
      select: { id: true, email: true },
    });
    if (legacyAdmin) {
      recipients.push({ userId: legacyAdmin.id, email: legacyAdmin.email });
    }
  }

  let createdCount = 0;
  let deduplicatedCount = 0;

  for (const recipient of recipients) {
    const perUserDedupe = `${input.dedupeKey}:${recipient.userId}`;
    try {
      await db.staffNotification.create({
        data: {
          gymId: targetGymId,
          accountId: input.accountId,
          userId: recipient.userId,
          type: input.type,
          title: input.title,
          body: input.body,
          actionUrl: input.actionUrl ?? "/dashboard/billing",
          metadata: input.metadata ?? Prisma.JsonNull,
          dedupeKey: perUserDedupe,
        },
      });
      createdCount += 1;

      if (recipient.email && input.emailAdapter) {
        await input.emailAdapter
          .send({
            to: recipient.email,
            subject: input.title,
            text: input.body,
            eventKey: perUserDedupe,
          })
          .catch((err) => {
            logger.warn("Best-effort email dispatch failed", {
              eventKey: perUserDedupe,
              error: err instanceof Error ? err.message : String(err),
            });
          });
      } else if (recipient.email) {
        await noopEmailAdapter.send({
          to: recipient.email,
          subject: input.title,
          text: input.body,
          eventKey: perUserDedupe,
        });
      }
    } catch (error) {
      const errorCode =
        error instanceof Prisma.PrismaClientKnownRequestError
          ? error.code
          : typeof error === "object" && error !== null && "code" in error
            ? String((error as { code?: unknown }).code)
            : null;
      if (errorCode === "P2002") {
        deduplicatedCount += 1;
        continue;
      }
      throw error;
    }
  }

  return { createdCount, deduplicatedCount };
}
