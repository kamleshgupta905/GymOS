import { NextRequest, NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import { ApiErrors } from "@/lib/api-handler";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import {
  deletePaymentHandler,
  updatePaymentHandler,
} from "@/domains/payments/handlers/update-payment";

const logger = createLogger("api-payments");

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;

  try {
    const authCtx = await requireAuthorizedGymContext(request, {
      permission: "canEditPayments",
    });
    if (authCtx instanceof NextResponse) return authCtx;
    const { id } = await params;
    return updatePaymentHandler(request, id);
  } catch (err) {
    logger.error("[PATCH /api/payments/[id]]", err as Error);
    return ApiErrors.internal("Update failed");
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;

  try {
    const authCtx = await requireAuthorizedGymContext(request, {
      adminOnly: true,
    });
    if (authCtx instanceof NextResponse) return authCtx;
    const { id } = await params;
    return deletePaymentHandler(request, id, authCtx.session.user.id);
  } catch (err) {
    logger.error("[DELETE /api/payments/[id]]", err as Error);
    return ApiErrors.internal("Delete failed");
  }
}
