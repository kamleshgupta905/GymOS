import { NextRequest } from "next/server";
import { withDurableRateLimit } from "@/lib/middleware/pg-rate-limit";
import { uploadSaasProofHandler } from "@/domains/platform/saas/handlers";

export async function POST(request: NextRequest) {
  const rl = await withDurableRateLimit(request, "strict");
  if (rl) return rl;

  return uploadSaasProofHandler(request);
}
