import { NextRequest } from "next/server";
import { withDurableRateLimit } from "@/lib/middleware/pg-rate-limit";
import { youpiPgWebhookPostHandler } from "@/domains/platform/saas/youpi-webhook-handler";

export async function POST(request: NextRequest) {
  const rl = await withDurableRateLimit(request, "strict");
  if (rl) return rl;
  return youpiPgWebhookPostHandler(request);
}
