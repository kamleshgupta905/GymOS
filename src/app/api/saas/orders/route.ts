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
import { createSaasUpiOrder } from "@/lib/saas/upi-payments";

const orderSchema = z
  .object({
    planId: z.string().trim().min(1).max(120),
  })
  .strict();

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

  const parsed = await parseJsonBody(request, orderSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const order = await createSaasUpiOrder({
      accountId,
      actorUserId: session.user.id,
      planIdentifier: parsed.data.planId,
    });
    return NextResponse.json({ success: true, ...order }, { status: 201 });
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
