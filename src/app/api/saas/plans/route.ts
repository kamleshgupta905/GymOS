import { NextRequest, NextResponse } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { getPublicCommercialPlans } from "@/lib/saas/subscriptions";

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;

  const plans = await getPublicCommercialPlans();
  return NextResponse.json({ success: true, plans });
}
