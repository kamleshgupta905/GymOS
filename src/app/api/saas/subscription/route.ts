import { NextRequest } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import {
  getSubscriptionOverviewHandler,
  selectPlanOrderHandler,
} from "@/domains/platform/saas/handlers";

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;

  return getSubscriptionOverviewHandler(request);
}

export async function POST(request: NextRequest) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;

  return selectPlanOrderHandler(request);
}
