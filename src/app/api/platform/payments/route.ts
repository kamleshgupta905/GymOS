import { NextRequest } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { platformPaymentsGetHandler } from "@/domains/platform/super-admin/handlers";

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;
  return platformPaymentsGetHandler(request);
}
