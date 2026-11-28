import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { PaymentTransactionStatus } from "@prisma/client";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import {
  YoupiTransactionError,
  createYoupiPaymentOrder,
  getYoupiTransactionStatus,
  listYoupiTransactionsForGym,
  processYoupiMemberWebhook,
  settleYoupiTransaction,
} from "@/lib/payments/youpi-transactions";
import { ApiErrors } from "@/lib/api-handler";

const createOrderSchema = z
  .object({
    memberId: z.string().trim().min(1).max(120),
    planId: z.string().trim().min(1).max(120),
    amount: z.coerce.number().positive().optional().nullable(),
    customerName: z.string().trim().max(120).optional().nullable(),
    customerPhone: z.string().trim().max(30).optional().nullable(),
    returnUrl: z.string().trim().url().max(512).optional().nullable(),
  })
  .strict();

const manualUtrVerifySchema = z
  .object({
    utrNumber: z.string().trim().min(6).max(64),
  })
  .strict();

function mapError(error: unknown) {
  if (error instanceof YoupiTransactionError) {
    return NextResponse.json(
      { success: false, error: error.message, code: error.code },
      { status: error.statusCode },
    );
  }
  throw error;
}

export async function handleCreateYoupiOrder(request: NextRequest) {
  const authCtx = await requireAuthorizedGymContext(request, {
    permission: "canEditPayments",
  });
  if (authCtx instanceof NextResponse) return authCtx;

  const parsed = await parseJsonBody(request, createOrderSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const transaction = await createYoupiPaymentOrder({
      gymId: authCtx.gymId,
      actorUserId: authCtx.session.user.id,
      memberId: parsed.data.memberId,
      planId: parsed.data.planId,
      amountOverride: parsed.data.amount ?? null,
      customerName: parsed.data.customerName ?? null,
      customerPhone: parsed.data.customerPhone ?? null,
      returnUrl: parsed.data.returnUrl ?? null,
    });
    return NextResponse.json({ success: true, transaction, orderId: transaction.orderId }, { status: 201 });
  } catch (error) {
    return mapError(error);
  }
}

export async function handleGetYoupiOrderStatus(request: NextRequest, orderId: string) {
  const authCtx = await requireAuthorizedGymContext(request, {
    permission: "canViewPayments",
  });
  if (authCtx instanceof NextResponse) return authCtx;

  try {
    const transaction = await getYoupiTransactionStatus({
      gymId: authCtx.gymId,
      orderId,
    });
    return NextResponse.json({ success: true, transaction, ...transaction });
  } catch (error) {
    return mapError(error);
  }
}

export async function handleListYoupiTransactions(request: NextRequest) {
  const authCtx = await requireAuthorizedGymContext(request, {
    permission: "canViewPayments",
  });
  if (authCtx instanceof NextResponse) return authCtx;

  const rawStatus = request.nextUrl.searchParams.get("status")?.trim();
  const validStatuses = new Set<PaymentTransactionStatus>([
    "PENDING",
    "OBSERVED_SUCCESS",
    "VERIFIED",
    "FAILED",
    "EXPIRED",
  ]);
  const status =
    rawStatus && validStatuses.has(rawStatus as PaymentTransactionStatus)
      ? (rawStatus as PaymentTransactionStatus)
      : undefined;

  const transactions = await listYoupiTransactionsForGym({
    gymId: authCtx.gymId,
    status,
  });

  return NextResponse.json({ success: true, transactions });
}

export async function handleManualVerifyUtr(request: NextRequest, orderId: string) {
  const authCtx = await requireAuthorizedGymContext(request, {
    permission: "canEditPayments",
    adminOnly: true,
  });
  if (authCtx instanceof NextResponse) return authCtx;

  const parsed = await parseJsonBody(request, manualUtrVerifySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const settled = await settleYoupiTransaction({
      orderId,
      targetStatus: "VERIFIED",
      utrNumber: parsed.data.utrNumber,
      actorUserId: authCtx.session.user.id,
      expectedGymId: authCtx.gymId,
    });
    return NextResponse.json({ success: true, ...settled });
  } catch (error) {
    return mapError(error);
  }
}

export async function handleYoupiMemberWebhook(request: NextRequest) {
  const rawBody = await request.text();
  try {
    const result = await processYoupiMemberWebhook(rawBody, request.headers);
    return NextResponse.json(result.body, { status: result.statusCode });
  } catch (error) {
    if (error instanceof YoupiTransactionError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.statusCode },
      );
    }
    return ApiErrors.internal("Failed to process YouPI-PG webhook");
  }
}
