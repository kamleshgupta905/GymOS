import { NextRequest, NextResponse } from "next/server";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import { ApiErrors } from "@/lib/api-handler";
import { withRateLimit } from "@/lib/middleware/rate-limit";

import { queueCampaignSend } from "@/domains/campaigns/service";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = withRateLimit(request, "moderate");
  if (rl) return rl;
  const context = await requireAuthorizedGymContext(request, { permission: "canSendBulkReminders" });
  if (context instanceof NextResponse) return context;
  const gymId = context.gymId;

  const { id } = await params;
  try {
    const campaign = await queueCampaignSend(gymId, id);
    return NextResponse.json({ success: true, data: campaign });
  } catch (e) {
    return ApiErrors.badRequest(e instanceof Error ? e.message : "Send failed");
  }
}
