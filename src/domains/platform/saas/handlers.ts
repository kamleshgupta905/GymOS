import { NextRequest, NextResponse } from "next/server";
import { AdminTaskPriority } from "@prisma/client";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ApiErrors } from "@/lib/api-handler";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import {
  readRequestedAccountIdFromRequest,
  resolveAccountIdForUser,
} from "@/lib/account-scope";
import { readRequestedGymIdFromRequest } from "@/lib/gym-scope";
import { enforceAccountOperation } from "@/lib/saas/entitlements";
import {
  getAccountSubscriptionOverview,
  SaasSubscriptionError,
  selectCommercialPlanOrder,
} from "@/lib/saas/subscriptions";
import {
  createSupportTicketForAccount,
  listSupportTicketsForAccount,
} from "@/lib/saas/support";
import {
  submitSaasUpiPayment,
  uploadSaasUpiProofService,
} from "@/lib/saas/upi-payments";

const submitPaymentSchema = z
  .object({
    planId: z.string().trim().min(1).max(120),
    utrNumber: z.string().trim().min(10).max(32),
    payerName: z.string().trim().max(120).optional().nullable(),
    screenshotStorageKey: z.string().trim().max(512).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

export async function uploadSaasProofHandler(request: NextRequest) {
  return uploadSaasUpiProofService({ request });
}

export async function listSaasPaymentsHandler(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return ApiErrors.unauthorized();

  const accountId = await resolveAccountIdForUser(
    session.user.id,
    readRequestedAccountIdFromRequest(request),
  );
  if (!accountId) return ApiErrors.badRequest("No workspace account found");

  const payments = await prisma.saasUpiPayment.findMany({
    where: { accountId },
    include: { SaasPlan: { select: { id: true, slug: true, name: true } } },
    orderBy: { submittedAt: "desc" },
    take: 30,
  });

  return NextResponse.json({
    success: true,
    payments: payments.map((p) => ({
      id: p.id,
      planId: p.planId,
      planSlug: p.SaasPlan.slug,
      planName: p.SaasPlan.name,
      subscriptionId: p.subscriptionId,
      amountInr: Number(p.amountInr),
      utrNumber: p.utrNumber,
      payerName: p.payerName,
      screenshotStorageKey: p.screenshotStorageKey,
      status: p.status,
      submittedAt: p.submittedAt.toISOString(),
      verifiedAt: p.verifiedAt?.toISOString() ?? null,
      rejectionReason: p.rejectionReason,
    })),
  });
}

export async function submitSaasPaymentHandler(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return ApiErrors.unauthorized();

  const accountId = await resolveAccountIdForUser(
    session.user.id,
    readRequestedAccountIdFromRequest(request),
  );
  if (!accountId) return ApiErrors.badRequest("No workspace account found");

  const blocked = await enforceAccountOperation({
    accountId,
    category: "PAYMENT_SUBMISSION",
    isSuperAdmin: session.user.isSuperAdmin === true,
  });
  if (blocked) return blocked;

  const parsed = await parseJsonBody(request, submitPaymentSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const payment = await submitSaasUpiPayment({
      accountId,
      actorUserId: session.user.id,
      planIdentifier: parsed.data.planId,
      utrNumber: parsed.data.utrNumber,
      payerName: parsed.data.payerName,
      screenshotStorageKey: parsed.data.screenshotStorageKey,
      notes: parsed.data.notes,
    });
    return NextResponse.json(
      {
        success: true,
        payment: {
          id: payment.id,
          planId: payment.planId,
          subscriptionId: payment.subscriptionId,
          amountInr: Number(payment.amountInr),
          utrNumber: payment.utrNumber,
          status: payment.status,
          submittedAt: payment.submittedAt.toISOString(),
        },
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof SaasSubscriptionError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.statusCode },
      );
    }
    throw error;
  }
}

const selectPlanSchema = z
  .object({
    planId: z.string().trim().min(1).max(120),
  })
  .strict();

export async function getSubscriptionOverviewHandler(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return ApiErrors.unauthorized();

  const accountId = await resolveAccountIdForUser(
    session.user.id,
    readRequestedAccountIdFromRequest(request),
  );
  if (!accountId) return ApiErrors.badRequest("No workspace account found");

  const overview = await getAccountSubscriptionOverview(accountId, undefined, {
    isSuperAdmin: session.user.isSuperAdmin === true,
  });
  if (!overview) return ApiErrors.notFound("Workspace account");

  return NextResponse.json({
    success: true,
    isSuperAdmin: session.user.isSuperAdmin === true,
    ...overview,
  });
}

export async function selectPlanOrderHandler(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return ApiErrors.unauthorized();

  const accountId = await resolveAccountIdForUser(
    session.user.id,
    readRequestedAccountIdFromRequest(request),
  );
  if (!accountId) return ApiErrors.badRequest("No workspace account found");

  const blocked = await enforceAccountOperation({
    accountId,
    category: "BILLING",
    isSuperAdmin: session.user.isSuperAdmin === true,
  });
  if (blocked) return blocked;

  const parsed = await parseJsonBody(request, selectPlanSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const result = await selectCommercialPlanOrder({
      accountId,
      actorUserId: session.user.id,
      planIdentifier: parsed.data.planId,
    });
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error) {
    if (error instanceof SaasSubscriptionError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.statusCode },
      );
    }
    throw error;
  }
}

const createTicketSchema = z
  .object({
    subject: z.string().trim().min(3).max(160),
    message: z.string().trim().min(5).max(4000),
    priority: z.nativeEnum(AdminTaskPriority).optional(),
    gymId: z.string().uuid().optional().nullable(),
  })
  .strict();

export async function listSupportTicketsHandler(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return ApiErrors.unauthorized();

  const accountId = await resolveAccountIdForUser(
    session.user.id,
    readRequestedAccountIdFromRequest(request),
  );
  if (!accountId) return ApiErrors.badRequest("No workspace account found");

  const tickets = await listSupportTicketsForAccount({ accountId });
  return NextResponse.json({ success: true, tickets });
}

export async function createSupportTicketHandler(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return ApiErrors.unauthorized();

  const accountId = await resolveAccountIdForUser(
    session.user.id,
    readRequestedAccountIdFromRequest(request),
  );
  if (!accountId) return ApiErrors.badRequest("No workspace account found");

  const blocked = await enforceAccountOperation({
    accountId,
    category: "SUPPORT",
    isSuperAdmin: session.user.isSuperAdmin === true,
  });
  if (blocked) return blocked;

  const parsed = await parseJsonBody(request, createTicketSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const ticket = await createSupportTicketForAccount({
      accountId,
      gymId: parsed.data.gymId ?? readRequestedGymIdFromRequest(request),
      actorUserId: session.user.id,
      subject: parsed.data.subject,
      message: parsed.data.message,
      priority: parsed.data.priority,
    });
    return NextResponse.json({ success: true, ticket }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_GYM") {
      return ApiErrors.forbidden("Requested gym does not belong to this workspace");
    }
    if (error instanceof Error && error.message === "ACCESS_DENIED") {
      return ApiErrors.forbidden("Workspace access denied");
    }
    throw error;
  }
}
