import { NextRequest, NextResponse } from "next/server";
import { ApiErrors } from "@/lib/api-handler";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { getTrainerLeaderboard } from "@/domains/trainers/leaderboard";
import { createLogger } from "@/lib/logger";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";

const logger = createLogger("api-trainer-leaderboard");

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;

  try {
    const authCtx = await requireAuthorizedGymContext(request, {
      permission: "canViewReports",
    });
    if (authCtx instanceof NextResponse) return authCtx;
    const { gymId } = authCtx;

    const days = parseInt(request.nextUrl.searchParams.get("days") ?? "90", 10);
    const board = await getTrainerLeaderboard(
      gymId,
      Number.isNaN(days) ? 90 : days,
    );
    return NextResponse.json(board);
  } catch (error) {
    logger.error("Trainer leaderboard failed", error as Error);
    return ApiErrors.internal("Failed to load trainer leaderboard");
  }
}
