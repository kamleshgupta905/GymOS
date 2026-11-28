import { NextRequest } from "next/server";
import { withDurableRateLimit } from "@/lib/middleware/pg-rate-limit";
import { handleYoupiMemberWebhook } from "@/domains/payments/handlers/youpi-transactions";

export async function POST(request: NextRequest) {
  const rl = await withDurableRateLimit(request, "strict");
  if (rl) return rl;
  return handleYoupiMemberWebhook(request);
}
