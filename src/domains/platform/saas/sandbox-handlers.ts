import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { ApiErrors } from "@/lib/api-handler";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import {
  readRequestedAccountIdFromRequest,
  resolveAccountIdForUser,
} from "@/lib/account-scope";
import { enforceAccountOperation } from "@/lib/saas/entitlements";
import { SaasSubscriptionError } from "@/lib/saas/subscriptions";
import {
  createSandboxSaasOrder,
  listSandboxOrdersForAccount,
  SaasPaymentOrderError,
} from "@/lib/saas/payment-orders";
import { SaasPaymentProviderConfigError } from "@/lib/saas/payment-provider";
import { getYoupiPgPublicSandboxStatus } from "@/lib/saas/youpi-pg/config";

const createSandboxOrderSchema = z
  .object({
    planId: z.string().trim().min(1).max(120),
    returnUrl: z.string().trim().url().max(512).optional().nullable(),
  })
  .strict();

export async function listSandboxOrdersHandler(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return ApiErrors.unauthorized();

  const accountId = await resolveAccountIdForUser(
    session.user.id,
    readRequestedAccountIdFromRequest(request),
  );
  if (!accountId) return ApiErrors.badRequest("No workspace account found");

  const orders = await listSandboxOrdersForAccount({ accountId });
  const providerStatus = getYoupiPgPublicSandboxStatus();

  return NextResponse.json({
    success: true,
    providerStatus,
    orders,
  });
}

export async function createSandboxOrderHandler(request: NextRequest) {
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

  const parsed = await parseJsonBody(request, createSandboxOrderSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const order = await createSandboxSaasOrder({
      accountId,
      actorUserId: session.user.id,
      planIdentifier: parsed.data.planId,
      returnUrl: parsed.data.returnUrl ?? null,
    });
    return NextResponse.json({ success: true, order }, { status: 201 });
  } catch (error) {
    if (
      error instanceof SaasPaymentOrderError ||
      error instanceof SaasSubscriptionError ||
      error instanceof SaasPaymentProviderConfigError
    ) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.statusCode },
      );
    }
    throw error;
  }
}
