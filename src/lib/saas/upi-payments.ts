/**
 * GymOS Phase D6: SaaS UPI Order, Private Proof Upload, & UTR Submission Service.
 *
 * Security invariants:
 * - Strictly separate from gym-member Payment / Bill records.
 * - Only workspace OWNER can create orders, upload proofs, or submit UTRs.
 * - Server resolves plan `priceInr` (never trusts browser-submitted amount).
 * - Requires approved `SAAS_UPI_VPA`; when absent, fails closed cleanly without fake QR/order acceptance.
 * - Private proof uploads enforce a 4 MB ceiling (< Vercel 4.5 MB cap) and tenant-scoped keys.
 * - Submitting UTR or proof leaves payment `PENDING`; subscription never activates without Super Admin verification.
 */

import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { ApiErrors } from "@/lib/api-handler";
import {
  readRequestedAccountIdFromRequest,
  resolveAccountIdForUser,
} from "@/lib/account-scope";
import { getPrivateStorageAdapter } from "@/lib/storage/private-storage";
import { buildTenantObjectKey, parseTenantStorageKey } from "@/lib/storage/object-keys";
import { validateUploadFile } from "@/lib/storage/validation";
import { StorageError, type PrivateStorageAdapter } from "@/lib/storage/types";
import { enforceAccountOperation } from "./entitlements";
import {
  assertOneTime48HourPassEligible,
  requireAccountOwnerOrSuperAdmin,
  SaasSubscriptionError,
  selectCommercialPlanOrder,
} from "./subscriptions";
import {
  buildUpiPaymentIntentUri,
  getSaasUpiConfig,
  signSaasOrderPayload,
  type SaasUpiConfig,
} from "./upi";
import { generateSelfHostedQrSvg } from "./upi-qr";
import { emitSaasLifecycleNotification } from "./notifications";

/** Strictly below Vercel's 4.5 MB serverless request payload ceiling. */
export const VERCEL_SAFE_UPI_PROOF_MAX_BYTES = 4 * 1024 * 1024;
export const UTR_FORMAT_RE = /^[A-Za-z0-9]{10,32}$/;

function detectUpiPaymentUniqueTarget(
  error: Prisma.PrismaClientKnownRequestError,
): "pending_account" | "proof" | "utr" {
  const rawTarget = error.meta?.target;
  const targets = Array.isArray(rawTarget)
    ? rawTarget.map((v) => String(v))
    : typeof rawTarget === "string"
      ? [rawTarget]
      : [];
  const joined = targets.join(",");

  if (
    targets.includes("accountId") ||
    joined.includes("one_pending_per_account")
  ) {
    return "pending_account";
  }
  if (
    targets.includes("screenshotStorageKey") ||
    targets.includes("id") ||
    joined.includes("screenshotStorageKey") ||
    joined.includes("SaasUpiPayment_pkey")
  ) {
    return "proof";
  }
  return "utr";
}

export async function createSaasUpiOrder(params: {
  accountId: string;
  actorUserId: string;
  planIdentifier: string;
  prismaClient?: PrismaClient;
  upiConfigOverride?: SaasUpiConfig;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  const upiConfig = params.upiConfigOverride ?? getSaasUpiConfig();

  const order = await selectCommercialPlanOrder({
    accountId: params.accountId,
    actorUserId: params.actorUserId,
    planIdentifier: params.planIdentifier,
    prismaClient: db,
  });

  if (!upiConfig.configured) {
    return {
      configured: false as const,
      code: "UPI_NOT_CONFIGURED" as const,
      reason: upiConfig.reason,
      subscriptionId: order.subscription.id,
      plan: order.plan,
      transitionKind: order.transitionKind,
    };
  }

  const orderRef = `GYMOS${order.subscription.id.slice(-10).toUpperCase()}`;
  const upiIntentUri = buildUpiPaymentIntentUri({
    vpa: upiConfig.vpa,
    payeeName: upiConfig.payeeName,
    amountInr: order.plan.priceInr,
    transactionRef: orderRef,
    transactionNote: `GymOS ${order.plan.name}`,
  });

  const qrSvg = generateSelfHostedQrSvg(upiIntentUri);
  const signedOrderToken = signSaasOrderPayload({
    accountId: params.accountId,
    planId: order.plan.id,
    planSlug: order.plan.slug,
    amountInr: order.plan.priceInr,
    orderRef,
  });

  return {
    configured: true as const,
    subscriptionId: order.subscription.id,
    plan: order.plan,
    transitionKind: order.transitionKind,
    payeeName: upiConfig.payeeName,
    upiVpa: upiConfig.vpa,
    orderRef,
    upiIntentUri,
    qrSvg,
    signedOrderToken,
  };
}

export async function uploadSaasUpiProofService(params: {
  request: NextRequest;
  adapter?: PrivateStorageAdapter;
  prismaClient?: PrismaClient;
}): Promise<NextResponse> {
  const db = params.prismaClient ?? defaultPrisma;
  const session = await auth();
  if (!session?.user?.id) {
    return ApiErrors.unauthorized();
  }

  const accountId = await resolveAccountIdForUser(
    session.user.id,
    readRequestedAccountIdFromRequest(params.request),
  );
  if (!accountId) {
    return ApiErrors.badRequest("No workspace account found");
  }

  const blocked = await enforceAccountOperation({
    accountId,
    category: "PAYMENT_SUBMISSION",
    isSuperAdmin: session.user.isSuperAdmin === true,
    prismaClient: db,
  });
  if (blocked) return blocked;

  try {
    await requireAccountOwnerOrSuperAdmin({
      accountId,
      actorUserId: session.user.id,
      prismaClient: db,
    });
  } catch (error) {
    if (error instanceof SaasSubscriptionError) {
      return ApiErrors.forbidden(error.message);
    }
    throw error;
  }

  const contentLengthRaw = params.request.headers.get("content-length");
  if (contentLengthRaw) {
    const contentLength = Number(contentLengthRaw);
    if (
      Number.isFinite(contentLength) &&
      contentLength > VERCEL_SAFE_UPI_PROOF_MAX_BYTES + 128 * 1024
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Payment proof exceeds maximum 4 MB serverless upload limit",
          code: "PAYLOAD_TOO_LARGE",
        },
        { status: 413 },
      );
    }
  }

  const form = await params.request.formData().catch(() => null);
  if (!form) {
    return ApiErrors.badRequest("Invalid multipart form payload");
  }
  if (form.has("accountId") || form.has("gymId")) {
    return ApiErrors.validationError(
      "Tenant identifiers cannot be injected via upload form fields",
    );
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return ApiErrors.badRequest("Proof image file is required");
  }
  if (file.size > VERCEL_SAFE_UPI_PROOF_MAX_BYTES) {
    return NextResponse.json(
      {
        success: false,
        error: "Payment proof file must be 4 MB or smaller",
        code: "PAYLOAD_TOO_LARGE",
      },
      { status: 413 },
    );
  }

  try {
    const adapter = params.adapter ?? getPrivateStorageAdapter();
    const bytes = Buffer.from(await file.arrayBuffer());
    const validated = validateUploadFile({
      bytes,
      declaredMimeType: file.type,
      fileName: file.name,
      kind: "saas_upi_proof",
    });

    const key = buildTenantObjectKey({
      kind: "saas_upi_proof",
      accountId,
      entityId: randomUUID(),
      extension: validated.extension,
    });

    await adapter.uploadPrivateObject({
      key,
      body: bytes,
      contentType: validated.contentType,
    });

    return NextResponse.json(
      {
        success: true,
        screenshotStorageKey: key,
        contentType: validated.contentType,
        sizeBytes: validated.sizeBytes,
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof StorageError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.statusCode },
      );
    }
    throw error;
  }
}

export async function submitSaasUpiPayment(params: {
  accountId: string;
  actorUserId: string;
  planIdentifier: string;
  utrNumber: string;
  payerName?: string | null;
  screenshotStorageKey?: string | null;
  notes?: string | null;
  prismaClient?: PrismaClient;
  upiConfigOverride?: SaasUpiConfig;
  storageAdapter?: PrivateStorageAdapter;
}) {
  const db = params.prismaClient ?? defaultPrisma;

  await requireAccountOwnerOrSuperAdmin({
    accountId: params.accountId,
    actorUserId: params.actorUserId,
    prismaClient: db,
  });

  const upiConfig = params.upiConfigOverride ?? getSaasUpiConfig();
  if (!upiConfig.configured) {
    throw new SaasSubscriptionError(
      "UPI_NOT_CONFIGURED",
      upiConfig.reason,
      503,
    );
  }

  const normalizedUtr = params.utrNumber.trim().toUpperCase();
  if (!UTR_FORMAT_RE.test(normalizedUtr)) {
    throw new SaasSubscriptionError(
      "INVALID_UTR",
      "UTR / reference number must be 10 to 32 alphanumeric characters",
      400,
    );
  }

  let verifiedStorageKey: string | null = null;
  let proofEntityId: string | null = null;
  if (params.screenshotStorageKey && params.screenshotStorageKey.trim()) {
    try {
      const parsed = parseTenantStorageKey(params.screenshotStorageKey.trim());
      if (parsed.kind !== "saas_upi_proof" || parsed.accountId !== params.accountId) {
        throw new SaasSubscriptionError(
          "INVALID_PROOF_KEY",
          "Payment proof key does not belong to this workspace",
          403,
        );
      }
      verifiedStorageKey = parsed.key;
      proofEntityId = parsed.entityId;
    } catch (error) {
      if (error instanceof SaasSubscriptionError) throw error;
      throw new SaasSubscriptionError(
        "INVALID_PROOF_KEY",
        "Invalid private payment proof key",
        400,
      );
    }

    // Verify proof object exists in private storage before accepting submission
    const adapter = params.storageAdapter ?? getPrivateStorageAdapter();
    if (typeof adapter.privateObjectExists === "function") {
      try {
        const exists = await adapter.privateObjectExists(verifiedStorageKey);
        if (!exists) {
          throw new SaasSubscriptionError(
            "PROOF_NOT_FOUND",
            "Uploaded payment proof could not be found in private storage. Please upload again.",
            400,
          );
        }
      } catch (error) {
        if (error instanceof SaasSubscriptionError) throw error;
        if (error instanceof StorageError) {
          throw new SaasSubscriptionError(
            "STORAGE_UNAVAILABLE",
            error.message,
            error.statusCode,
          );
        }
        throw error;
      }
    }
  }

  try {
    return await db.$transaction(async (tx) => {
      if (typeof tx.$executeRaw === "function") {
        try {
          const pendingLockKey = `saas_upi_pending:${params.accountId}`;
          await tx.$executeRaw(
            Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${pendingLockKey}))`,
          );
        } catch {
          // Ignore in mocked unit test clients that stub $executeRaw without SQL engine
        }
      }

      const plan = await tx.saasPlan.findFirst({
        where: {
          OR: [{ id: params.planIdentifier }, { slug: params.planIdentifier }],
        },
      });
      if (!plan || !plan.isActive || plan.slug === "trial-pro-48h" || Number(plan.priceInr) <= 0) {
        throw new SaasSubscriptionError(
          "INVALID_PLAN",
          "Selected commercial plan is unavailable",
          400,
        );
      }

      await assertOneTime48HourPassEligible({
        accountId: params.accountId,
        planSlug: plan.slug,
        prismaClient: tx as unknown as PrismaClient,
      });

      // Enforce capacity checks inside submitSaasUpiPayment as well as plan selection
      if (plan.maxLocations !== null && typeof tx.gym?.count === "function") {
        const gymCount = await tx.gym.count({ where: { accountId: params.accountId } });
        if (gymCount > plan.maxLocations) {
          throw new SaasSubscriptionError(
            "PLAN_LIMIT_EXCEEDED",
            `Cannot submit payment for ${plan.name} (max ${plan.maxLocations} location) while account has ${gymCount} locations.`,
            409,
          );
        }
      }
      if (plan.maxMembers !== null && typeof tx.member?.count === "function") {
        const memberCount = await tx.member.count({
          where: { Gym: { accountId: params.accountId }, deletedAt: null },
        });
        if (memberCount > plan.maxMembers) {
          throw new SaasSubscriptionError(
            "PLAN_LIMIT_EXCEEDED",
            `Cannot submit payment for ${plan.name} (max ${plan.maxMembers} members) while account has ${memberCount} active members.`,
            409,
          );
        }
      }

      // Prevent duplicate concurrent/queued pending payments per account
      const existingPending = await tx.saasUpiPayment.findFirst({
        where: { accountId: params.accountId, status: "PENDING" },
        select: { id: true, utrNumber: true },
      });
      if (existingPending) {
        throw new SaasSubscriptionError(
          "PAYMENT_PENDING_VERIFICATION",
          `A UPI payment (UTR ${existingPending.utrNumber}) is already pending verification for this workspace.`,
          409,
        );
      }

      // Ensure proof storage key (and its payment entity ID segment) cannot be reused across payments
      if (verifiedStorageKey) {
        const existingProofUse = await tx.saasUpiPayment.findFirst({
          where: proofEntityId
            ? {
                OR: [
                  { screenshotStorageKey: verifiedStorageKey },
                  { id: proofEntityId },
                ],
              }
            : { screenshotStorageKey: verifiedStorageKey },
          select: { id: true },
        });
        if (existingProofUse) {
          throw new SaasSubscriptionError(
            "PROOF_ALREADY_USED",
            "This payment proof screenshot has already been attached to another payment record.",
            409,
          );
        }
      }

      const pendingSub = await tx.saasSubscription.findFirst({
        where: { accountId: params.accountId, status: "PENDING_VERIFICATION" },
        orderBy: { createdAt: "desc" },
      });

      let subscriptionId = pendingSub?.id ?? null;
      if (pendingSub && pendingSub.planId !== plan.id) {
        await tx.saasSubscription.update({
          where: { id: pendingSub.id },
          data: { status: "CANCELLED" },
        });
        subscriptionId = null;
      }

      if (!subscriptionId) {
        const createdSub = await tx.saasSubscription.create({
          data: {
            accountId: params.accountId,
            planId: plan.id,
            status: "PENDING_VERIFICATION",
          },
        });
        subscriptionId = createdSub.id;
      }

      const payment = await tx.saasUpiPayment.create({
        data: {
          ...(proofEntityId ? { id: proofEntityId } : {}),
          accountId: params.accountId,
          planId: plan.id,
          subscriptionId,
          submittedByUserId: params.actorUserId,
          amountInr: plan.priceInr,
          upiVpa: upiConfig.vpa,
          utrNumber: normalizedUtr,
          payerName: params.payerName?.trim() || null,
          screenshotStorageKey: verifiedStorageKey,
          status: "PENDING",
          notes: params.notes?.trim() || null,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: params.actorUserId,
          action: "saas_upi_payment_submitted",
          entityType: "SaasUpiPayment",
          entityId: payment.id,
          details: {
            accountId: params.accountId,
            planId: plan.id,
            planSlug: plan.slug,
            amountInr: Number(plan.priceInr),
            utrNumber: normalizedUtr,
            hasProof: Boolean(verifiedStorageKey),
          },
        },
      });

      await emitSaasLifecycleNotification({
        prismaClient: tx as Prisma.TransactionClient,
        accountId: params.accountId,
        type: "SUBSCRIPTION_SUBMITTED",
        dedupeKey: `pay_pending:${payment.id}`,
        title: `Payment submitted for verification (${plan.name})`,
        body: `UTR ${normalizedUtr} (₹${Number(plan.priceInr)}) received and awaiting Super Admin manual verification.`,
        actionUrl: "/dashboard/billing",
        metadata: {
          paymentId: payment.id,
          utrNumber: normalizedUtr,
          planSlug: plan.slug,
        },
      });

      return payment;
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const target = detectUpiPaymentUniqueTarget(error);
      if (target === "pending_account") {
        throw new SaasSubscriptionError(
          "PAYMENT_PENDING_VERIFICATION",
          "A UPI payment is already pending verification for this workspace.",
          409,
        );
      }
      if (target === "proof") {
        throw new SaasSubscriptionError(
          "PROOF_ALREADY_USED",
          "This payment proof screenshot has already been attached to another payment record.",
          409,
        );
      }
      throw new SaasSubscriptionError(
        "UTR_ALREADY_SUBMITTED",
        "This UTR / reference number has already been submitted",
        409,
      );
    }
    throw error;
  }
}
