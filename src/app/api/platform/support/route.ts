import { NextRequest } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import {
  platformSupportGetHandler,
  platformSupportPatchHandler,
} from "@/domains/platform/super-admin/handlers";

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;
  return platformSupportGetHandler(request);
}

export async function PATCH(request: NextRequest) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;
  return platformSupportPatchHandler(request);
}
