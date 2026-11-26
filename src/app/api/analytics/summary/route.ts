import { NextRequest, NextResponse } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { analyticsSummaryHandler } from "@/domains/analytics/handlers/summary";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;
  const authCtx = await requireAuthorizedGymContext(request, {
    permission: "canViewReports",
  });
  if (authCtx instanceof NextResponse) return authCtx;
  return analyticsSummaryHandler(request);
}
