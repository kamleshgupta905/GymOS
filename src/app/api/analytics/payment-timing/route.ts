import { NextRequest, NextResponse } from "next/server";
import { ApiErrors } from "@/lib/api-handler";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { getPaymentTimingInsights } from "@/domains/payments/payment-timing-insights";
import { createLogger } from "@/lib/logger";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";

const logger = createLogger("api-payment-timing");

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;

  try {
    const authCtx = await requireAuthorizedGymContext(request, {
      permission: "canViewReports",
    });
    if (authCtx instanceof NextResponse) return authCtx;
    const { gymId } = authCtx;

    const memberId = request.nextUrl.searchParams.get("memberId") ?? undefined;
    const insights = await getPaymentTimingInsights(gymId, memberId);
    return NextResponse.json(insights);
  } catch (error) {
    logger.error("Payment timing failed", error as Error);
    return ApiErrors.internal("Failed to load payment timing");
  }
}
