import { NextRequest, NextResponse } from "next/server";
import { ApiErrors } from "@/lib/api-handler";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { buildAttendanceHeatmap } from "@/domains/analytics/attendance-heatmap";
import { createLogger } from "@/lib/logger";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";

const logger = createLogger("api-attendance-heatmap");

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;

  try {
    const authCtx = await requireAuthorizedGymContext(request, {
      permission: "canViewReports",
    });
    if (authCtx instanceof NextResponse) return authCtx;
    const { gymId } = authCtx;

    const days = parseInt(request.nextUrl.searchParams.get("days") ?? "28", 10);
    const heatmap = await buildAttendanceHeatmap(
      gymId,
      Number.isNaN(days) ? 28 : Math.min(90, Math.max(7, days)),
    );

    return NextResponse.json(heatmap);
  } catch (error) {
    logger.error("Heatmap failed", error as Error);
    return ApiErrors.internal("Failed to build attendance heatmap");
  }
}
