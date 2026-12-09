import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { ApiErrors } from "@/lib/api-handler";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import {
  readRequestedAccountIdFromRequest,
  resolveAccountIdForUser,
} from "@/lib/account-scope";
import { enforceAccountOperation } from "@/lib/saas/entitlements";
import { SaasSubscriptionError } from "@/lib/saas/subscriptions";
import {
  createLiveYoupiSaasOrder,
  listLiveYoupiOrdersForAccount,
  SaasPaymentOrderError,
} from "@/lib/saas/payment-orders";
import {
  SaasPaymentProviderConfigError,
  SaasPaymentProviderError,
} from "@/lib/saas/payment-provider";
import { getYoupiPgPublicLiveStatus } from "@/lib/saas/youpi-pg/config";
import {
  getPaylumaPublicStatus,
  isPaylumaConfigured,
} from "@/lib/saas/payluma/provider";

const createLiveOrderSchema = z
  .object({
    planId: z.string().trim().min(1).max(120),
    returnUrl: z.string().trim().url().max(512).optional().nullable(),
  })
  .strict();

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;

  const session = await auth();
  if (!session?.user?.id) return ApiErrors.unauthorized();

  const accountId = await resolveAccountIdForUser(
    session.user.id,
    readRequestedAccountIdFromRequest(request),
  );
  if (!accountId) return ApiErrors.badRequest("No workspace account found");

  const [orders, providerStatus] = await Promise.all([
    listLiveYoupiOrdersForAccount({ accountId }),
    Promise.resolve(
      isPaylumaConfigured()
        ? getPaylumaPublicStatus()
        : getYoupiPgPublicLiveStatus(),
    ),
  ]);

  return NextResponse.json({
    success: true,
    providerStatus,
    orders,
  });
}

export async function POST(request: NextRequest) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;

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

  const parsed = await parseJsonBody(request, createLiveOrderSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const order = await createLiveYoupiSaasOrder({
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
      error instanceof SaasPaymentProviderConfigError ||
      error instanceof SaasPaymentProviderError
    ) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.statusCode, ...(error.code === "PAYMENT_VERIFICATION_OFFLINE" ? { headers: { "Retry-After": "60", "Cache-Control": "no-store" } } : {}) },
      );
    }
    console.error(
      "[api/saas/youpi-orders] unexpected error:",
      error instanceof Error ? error.message : String(error),
    );
    return ApiErrors.internal("Could not start UPI checkout. Please try again shortly.");
  }
}
