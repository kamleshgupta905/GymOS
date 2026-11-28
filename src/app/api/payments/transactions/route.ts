import { NextRequest } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { handleListYoupiTransactions } from "@/domains/payments/handlers/youpi-transactions";

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;
  return handleListYoupiTransactions(request);
}
