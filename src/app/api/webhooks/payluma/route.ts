import { NextRequest } from "next/server";
import { withDurableRateLimit } from "@/lib/middleware/pg-rate-limit";
import { paylumaWebhookPostHandler } from "@/domains/platform/saas/payluma-webhook-handler";

export async function POST(request: NextRequest) {
  const rl = await withDurableRateLimit(request, "strict");
  if (rl) return rl;
  return paylumaWebhookPostHandler(request);
}
