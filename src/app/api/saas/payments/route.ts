import { NextRequest } from "next/server";
import { withDurableRateLimit } from "@/lib/middleware/pg-rate-limit";
import {
  listSaasPaymentsHandler,
  submitSaasPaymentHandler,
} from "@/domains/platform/saas/handlers";

export async function GET(request: NextRequest) {
  const rl = await withDurableRateLimit(request, "lenient");
  if (rl) return rl;
  return listSaasPaymentsHandler(request);
}

export async function POST(request: NextRequest) {
  const rl = await withDurableRateLimit(request, "strict");
  if (rl) return rl;
  return submitSaasPaymentHandler(request);
}
