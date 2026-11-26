import { NextRequest, NextResponse } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { cashflowHandler } from "@/domains/analytics/handlers/cashflow";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;
  const authCtx = await requireAuthorizedGymContext(request, {
    permission: "canViewReports",
  });
  if (authCtx instanceof NextResponse) return authCtx;
  return cashflowHandler(request);
}
