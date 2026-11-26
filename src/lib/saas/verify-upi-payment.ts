/**
 * GymOS Phase 2 SaaS UPI Payment Verification Service.
 * Enforces Super Admin-only authorization (`User.isSuperAdmin === true` and `isActive === true`),
 * atomic PENDING -> VERIFIED/REJECTED state transitions, and immutable AuditLog recording.
 */
import type { PrismaClient } from "@prisma/client";

export class SaasBillingAuthError extends Error {
  readonly statusCode = 403;
  constructor(message = "Super Admin access required to verify SaaS payments") {
    super(message);
    this.name = "SaasBillingAuthError";
  }
}

export class SaasBillingConflictError extends Error {
  readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = "SaasBillingConflictError";
  }
}

export type VerifySaasUpiPaymentInput = {
  prisma: PrismaClient;
  actorUserId: string;
  paymentId: string;
  decision: "VERIFIED" | "REJECTED";
  rejectionReason?: string;
};

export type VerifySaasUpiPaymentResult = {
  paymentId: string;
  status: "VERIFIED" | "REJECTED";
  subscriptionId: string | null;
};

export async function verifySaasUpiPaymentByActor(
  input: VerifySaasUpiPaymentInput,
): Promise<VerifySaasUpiPaymentResult> {
  const { prisma, actorUserId, paymentId, decision, rejectionReason } = input;

  if (!actorUserId) {
    throw new SaasBillingAuthError("Authentication required");
  }

  const actor = await prisma.user.findUnique({
    where: { id: actorUserId },
    select: { id: true, isActive: true, isSuperAdmin: true },
  });

  if (!actor || !actor.isActive || !actor.isSuperAdmin) {
    throw new SaasBillingAuthError(
      "Only an active Super Admin can verify or reject SaaS UPI payments",
    );
  }

  if (decision === "REJECTED" && !rejectionReason?.trim()) {
    throw new SaasBillingConflictError("Rejection reason is required");
  }

  return prisma.$transaction(async (tx) => {
    const existing = await tx.saasUpiPayment.findUnique({
      where: { id: paymentId },
      include: { SaasPlan: true },
    });

    if (!existing) {
      throw new SaasBillingConflictError("SaaS UPI payment not found");
    }
    if (existing.status !== "PENDING") {
      throw new SaasBillingConflictError(
        `Payment already processed with status ${existing.status}`,
      );
    }

    const now = new Date();
    const claimed = await tx.saasUpiPayment.updateMany({
      where: { id: paymentId, status: "PENDING" },
      data:
        decision === "VERIFIED"
          ? {
              status: "VERIFIED",
              verifiedAt: now,
              verifiedByUserId: actor.id,
            }
          : {
              status: "REJECTED",
              verifiedAt: now,
              verifiedByUserId: actor.id,
              rejectionReason: rejectionReason!.trim(),
            },
    });

    if (claimed.count !== 1) {
      throw new SaasBillingConflictError("Payment was already processed concurrently");
    }

    if (decision === "REJECTED") {
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: "saas_upi_payment_rejected",
          entityType: "SaasUpiPayment",
          entityId: existing.id,
          details: {
            accountId: existing.accountId,
            utrNumber: existing.utrNumber,
            reason: rejectionReason!.trim(),
          },
        },
      });
      return {
        paymentId: existing.id,
        status: "REJECTED",
        subscriptionId: null,
      };
    }

    const periodStart = now;
    const periodEnd = new Date(
      now.getTime() + existing.SaasPlan.billingCycleDays * 86_400_000,
    );

    const subscription = await tx.saasSubscription.create({
      data: {
        accountId: existing.accountId,
        planId: existing.planId,
        status: "ACTIVE",
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        activatedByPaymentId: existing.id,
      },
    });

    await tx.saasUpiPayment.update({
      where: { id: existing.id },
      data: { subscriptionId: subscription.id },
    });

    await tx.account.update({
      where: { id: existing.accountId },
      data: { status: "ACTIVE" },
    });

    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action: "saas_upi_payment_verified",
        entityType: "SaasUpiPayment",
        entityId: existing.id,
        details: {
          accountId: existing.accountId,
          subscriptionId: subscription.id,
          planSlug: existing.SaasPlan.slug,
          utrNumber: existing.utrNumber,
        },
      },
    });

    return {
      paymentId: existing.id,
      status: "VERIFIED",
      subscriptionId: subscription.id,
    };
  });
}
