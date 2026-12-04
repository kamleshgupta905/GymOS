import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { ApiErrors } from "@/lib/api-handler";
import { prisma } from "@/lib/prisma";
import { requireSuperAdminApi } from "@/lib/saas/super-admin-auth";
import {
  SaasBillingAuthError,
  SaasBillingConflictError,
  verifySaasUpiPaymentByActor,
} from "@/lib/saas/verify-upi-payment";
import { updateSupportTicketBySuperAdmin } from "@/lib/saas/support";
import { StorageError } from "@/lib/storage/types";
import { toStorageErrorResponse } from "@/lib/storage/tenant-storage-service";
import {
  extendAccountTrialBySuperAdmin,
  getPlatformOverview,
  grantComplimentaryAccessBySuperAdmin,
  listAllSaasPlansForPlatform,
  listPlatformAuditAndSecurityLogs,
  listPlatformGyms,
  listPlatformOwners,
  listPlatformSubscriptions,
  listPlatformSupportTickets,
  listPlatformUpiPayments,
  parsePagination,
  revokeAccountAccessBySuperAdmin,
  setAccountSuspensionBySuperAdmin,
  setOwnerUserActiveBySuperAdmin,
  signProofUrlForSuperAdmin,
  upsertCommercialPlanBySuperAdmin,
} from "./service";

const subActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("EXTEND_TRIAL"),
    accountId: z.string().uuid(),
    extraHours: z.number().int().min(1).max(8760),
    reason: z.string().trim().min(3).max(500),
  }),
  z.object({
    action: z.literal("SUSPEND"),
    accountId: z.string().uuid(),
    reason: z.string().trim().min(3).max(500),
  }),
  z.object({
    action: z.literal("UNSUSPEND"),
    accountId: z.string().uuid(),
    reason: z.string().trim().min(3).max(500),
  }),
  z.object({
    action: z.literal("GRANT_COMPLIMENTARY_PLAN"),
    accountId: z.string().uuid(),
    planId: z.string().trim().min(1).max(120),
    durationDays: z.number().int().min(1).max(3650),
    reason: z.string().trim().min(3).max(500),
  }),
  z.object({
    action: z.literal("REVOKE_ACCESS"),
    accountId: z.string().uuid(),
    reason: z.string().trim().min(3).max(500),
  }),
  z.object({
    action: z.literal("SET_USER_ACTIVE"),
    userId: z.string().trim().min(1).max(120),
    isActive: z.boolean(),
    reason: z.string().trim().min(3).max(500),
  }),
]);

const planSchema = z
  .object({
    slug: z.string().trim().min(2).max(60),
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(300).optional().nullable(),
    priceInr: z.number().positive(),
    billingCycleDays: z.number().int().min(1).max(3660),
    maxMembers: z.number().int().min(1).optional().nullable(),
    maxLocations: z.number().int().min(1).optional().nullable(),
    features: z.array(z.string().trim().max(80)).optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(1).max(1000).optional(),
  })
  .strict();

const verifyPaymentSchema = z
  .object({
    decision: z.enum(["VERIFIED", "REJECTED"]),
    rejectionReason: z.string().trim().max(500).optional(),
  })
  .strict();

const updateTicketSchema = z
  .object({
    ticketId: z.string().trim().min(1),
    status: z.enum(["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"]),
    adminNotes: z.string().trim().max(2000).optional().nullable(),
  })
  .strict();

export async function platformOverviewGetHandler() {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;
  const overview = await getPlatformOverview();
  return NextResponse.json({ success: true, ...overview });
}

export async function platformGymsGetHandler(request: NextRequest) {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;
  const { page, limit, skip, q } = parsePagination(request.nextUrl.searchParams);
  const rawStatus = request.nextUrl.searchParams.get("status");
  const status =
    rawStatus === "TRIAL" ||
    rawStatus === "ACTIVE" ||
    rawStatus === "EXPIRED" ||
    rawStatus === "SUSPENDED"
      ? rawStatus
      : undefined;
  const result = await listPlatformGyms({ page, limit, skip, q, status });
  return NextResponse.json({ success: true, ...result });
}

export async function platformOwnersGetHandler(request: NextRequest) {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;
  const { page, limit, skip, q } = parsePagination(request.nextUrl.searchParams);
  const result = await listPlatformOwners({ page, limit, skip, q });
  return NextResponse.json({ success: true, ...result });
}

export async function platformSubscriptionsGetHandler(request: NextRequest) {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;
  const { page, limit, skip, q } = parsePagination(request.nextUrl.searchParams);
  const status = request.nextUrl.searchParams.get("status") ?? undefined;
  const result = await listPlatformSubscriptions({ page, limit, skip, q, status });
  return NextResponse.json({ success: true, ...result });
}

export async function platformSubscriptionsPostHandler(request: NextRequest) {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;
  const parsed = await parseJsonBody(request, subActionSchema);
  if (!parsed.ok) return parsed.response;

  try {
    if (parsed.data.action === "EXTEND_TRIAL") {
      const updated = await extendAccountTrialBySuperAdmin({
        accountId: parsed.data.accountId,
        actorUserId: actor.userId,
        extraHours: parsed.data.extraHours,
        reason: parsed.data.reason,
      });
      return NextResponse.json({ success: true, account: updated });
    }

    if (parsed.data.action === "GRANT_COMPLIMENTARY_PLAN") {
      const result = await grantComplimentaryAccessBySuperAdmin({
        accountId: parsed.data.accountId,
        actorUserId: actor.userId,
        planId: parsed.data.planId,
        durationDays: parsed.data.durationDays,
        reason: parsed.data.reason,
      });
      return NextResponse.json({ success: true, ...result });
    }

    if (parsed.data.action === "REVOKE_ACCESS") {
      const updated = await revokeAccountAccessBySuperAdmin({
        accountId: parsed.data.accountId,
        actorUserId: actor.userId,
        reason: parsed.data.reason,
      });
      return NextResponse.json({ success: true, account: updated });
    }

    if (parsed.data.action === "SET_USER_ACTIVE") {
      const updatedUser = await setOwnerUserActiveBySuperAdmin({
        targetUserId: parsed.data.userId,
        actorUserId: actor.userId,
        isActive: parsed.data.isActive,
        reason: parsed.data.reason,
      });
      return NextResponse.json({ success: true, user: updatedUser });
    }

    const updated = await setAccountSuspensionBySuperAdmin({
      accountId: parsed.data.accountId,
      actorUserId: actor.userId,
      suspend: parsed.data.action === "SUSPEND",
      reason: parsed.data.reason,
    });
    return NextResponse.json({ success: true, account: updated });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === "ACCOUNT_NOT_FOUND") {
        return ApiErrors.notFound("Account");
      }
      if (err.message === "PLAN_NOT_FOUND") {
        return ApiErrors.notFound("Plan");
      }
      if (err.message === "USER_NOT_FOUND") {
        return ApiErrors.notFound("User");
      }
      if (err.message === "INTERNAL_TRIAL_PLAN_LOCKED") {
        return ApiErrors.forbidden("Cannot grant internal trial plan as a complimentary commercial plan");
      }
      if (err.message === "SELF_DEACTIVATION_FORBIDDEN") {
        return ApiErrors.forbidden("Super Admin cannot deactivate their own account");
      }
      if (err.message === "SUPER_ADMIN_PROTECTED") {
        return ApiErrors.forbidden("Cannot deactivate another Super Admin account");
      }
    }
    throw err;
  }
}

export async function platformPlansGetHandler() {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;
  const plans = await listAllSaasPlansForPlatform();
  return NextResponse.json({ success: true, plans });
}

export async function platformPlansMutateHandler(request: NextRequest) {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;
  const parsed = await parseJsonBody(request, planSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const plan = await upsertCommercialPlanBySuperAdmin({
      actorUserId: actor.userId,
      ...parsed.data,
    });
    return NextResponse.json({ success: true, plan });
  } catch (err) {
    if (err instanceof Error && err.message === "INTERNAL_TRIAL_PLAN_LOCKED") {
      return ApiErrors.forbidden("Internal trial-pro-48h plan cannot be converted into a commercial plan");
    }
    if (err instanceof Error && err.message === "COMMERCIAL_PRICE_REQUIRED") {
      return ApiErrors.validationError("Commercial plan price must be greater than 0");
    }
    throw err;
  }
}

export async function platformPaymentsGetHandler(request: NextRequest) {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;
  const { page, limit, skip, q } = parsePagination(request.nextUrl.searchParams);
  const rawStatus = request.nextUrl.searchParams.get("status");
  const status =
    rawStatus === "PENDING" || rawStatus === "VERIFIED" || rawStatus === "REJECTED"
      ? rawStatus
      : undefined;
  const gymId = request.nextUrl.searchParams.get("gymId") ?? undefined;
  const from = request.nextUrl.searchParams.get("from") ?? undefined;
  const to = request.nextUrl.searchParams.get("to") ?? undefined;
  const proofKey = request.nextUrl.searchParams.get("proofKey");
  if (proofKey) {
    try {
      const signed = await signProofUrlForSuperAdmin(proofKey);
      return NextResponse.json({ success: true, signed });
    } catch (err) {
      if (err instanceof StorageError) {
        return toStorageErrorResponse(err);
      }
      return ApiErrors.validationError("Invalid proof key");
    }
  }

  const result = await listPlatformUpiPayments({
    page,
    limit,
    skip,
    status,
    gymId,
    q,
    from,
    to,
  });
  return NextResponse.json({ success: true, ...result });
}

export async function platformVerifyPaymentPostHandler(
  request: NextRequest,
  paymentId: string,
) {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;
  const parsed = await parseJsonBody(request, verifyPaymentSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const result = await verifySaasUpiPaymentByActor({
      prisma,
      actorUserId: actor.userId,
      paymentId,
      decision: parsed.data.decision,
      rejectionReason: parsed.data.rejectionReason,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    if (err instanceof SaasBillingAuthError) {
      return ApiErrors.forbidden(err.message);
    }
    if (err instanceof SaasBillingConflictError) {
      return ApiErrors.conflict(err.message);
    }
    throw err;
  }
}

export async function platformSupportGetHandler(request: NextRequest) {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;
  const { page, limit, skip, q } = parsePagination(request.nextUrl.searchParams);
  const rawStatus = request.nextUrl.searchParams.get("status");
  const status =
    rawStatus === "OPEN" ||
    rawStatus === "IN_PROGRESS" ||
    rawStatus === "RESOLVED" ||
    rawStatus === "CLOSED"
      ? rawStatus
      : undefined;
  const result = await listPlatformSupportTickets({ page, limit, skip, status, q });
  return NextResponse.json({ success: true, ...result });
}

export async function platformSupportPatchHandler(request: NextRequest) {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;
  const parsed = await parseJsonBody(request, updateTicketSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const ticket = await updateSupportTicketBySuperAdmin({
      ticketId: parsed.data.ticketId,
      actorUserId: actor.userId,
      status: parsed.data.status,
      adminNotes: parsed.data.adminNotes,
    });
    return NextResponse.json({ success: true, ticket });
  } catch (err) {
    if (err instanceof Error && err.message === "NOT_FOUND") {
      return ApiErrors.notFound("Support ticket");
    }
    throw err;
  }
}

export async function platformAuditLogsGetHandler(request: NextRequest) {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;
  const { page, limit, skip, q } = parsePagination(request.nextUrl.searchParams);
  const entityType = request.nextUrl.searchParams.get("entityType") ?? undefined;
  const result = await listPlatformAuditAndSecurityLogs({
    page,
    limit,
    skip,
    q,
    entityType,
  });
  return NextResponse.json({ success: true, ...result });
}
