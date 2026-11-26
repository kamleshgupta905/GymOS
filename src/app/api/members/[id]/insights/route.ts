import { NextRequest, NextResponse } from "next/server";
import { ApiErrors } from "@/lib/api-handler";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { getMemberInsights } from "@/domains/members/member-insights";
import { createLogger } from "@/lib/logger";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";

const logger = createLogger("api-member-insights");

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;

  try {
    const { id } = await params;
    const authCtx = await requireAuthorizedGymContext(request, {
      permission: "canViewMembers",
      trainerMemberId: id,
    });
    if (authCtx instanceof NextResponse) return authCtx;
    const { gymId } = authCtx;

    const insights = await getMemberInsights(gymId, id);
    if (!insights) return ApiErrors.notFound("Member");

    return NextResponse.json(insights);
  } catch (error) {
    logger.error("Member insights failed", error as Error);
    return ApiErrors.internal("Failed to load member insights");
  }
}
