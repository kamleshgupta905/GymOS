import { NextRequest, NextResponse } from "next/server";
import { noStoreJson } from "@/lib/api-cache";
import { listPaymentsHandler } from "@/domains/payments/handlers/list-payments";
import { createPaymentHandler } from "@/domains/payments/handlers/create-payment";
import { mapCreatePaymentRouteError } from "@/domains/payments/handlers/route-errors";
import { getPaymentQueries, getPaymentService } from "@/domains/payments/adapters";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { createLogger } from "@/lib/logger";
import { ApiErrors } from "@/lib/api-handler";
import { successResponse } from "@/lib/api-response";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";

const logger = createLogger("api-payments");

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;
  try {
    const authCtx = await requireAuthorizedGymContext(request, {
      permission: "canViewPayments",
    });
    if (authCtx instanceof NextResponse) return authCtx;
    const response = await listPaymentsHandler(request, getPaymentQueries());
    if (!response.ok) return response;
    return noStoreJson(await response.json());
  } catch (error) {
    logger.error("Error fetching payments:", error as Error);
    return ApiErrors.internal("Failed to fetch payments");
  }
}

export async function POST(request: NextRequest) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;
  try {
    const authCtx = await requireAuthorizedGymContext(request, {
      permission: "canEditPayments",
    });
    if (authCtx instanceof NextResponse) return authCtx;
    const response = await createPaymentHandler(request, getPaymentService());
    if (!response.ok) return response;
    return successResponse(await response.json(), 201);
  } catch (error) {
    return mapCreatePaymentRouteError(error);
  }
}
