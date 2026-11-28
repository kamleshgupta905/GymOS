import { NextRequest } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { handleManualVerifyUtr } from "@/domains/payments/handlers/youpi-transactions";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ orderId: string }> },
) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;
  const { orderId } = await context.params;
  return handleManualVerifyUtr(request, orderId);
}
