import { NextRequest } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import {
  platformSubscriptionsGetHandler,
  platformSubscriptionsPostHandler,
} from "@/domains/platform/super-admin/handlers";

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;
  return platformSubscriptionsGetHandler(request);
}

export async function POST(request: NextRequest) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;
  return platformSubscriptionsPostHandler(request);
}
