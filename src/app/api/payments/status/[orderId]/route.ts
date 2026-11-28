import { NextRequest } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { handleGetYoupiOrderStatus } from "@/domains/payments/handlers/youpi-transactions";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ orderId: string }> },
) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;
  const { orderId } = await context.params;
  return handleGetYoupiOrderStatus(request, orderId);
}
