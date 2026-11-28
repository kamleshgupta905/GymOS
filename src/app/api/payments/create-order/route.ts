import { NextRequest } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { handleCreateYoupiOrder } from "@/domains/payments/handlers/youpi-transactions";

export async function POST(request: NextRequest) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;
  return handleCreateYoupiOrder(request);
}
