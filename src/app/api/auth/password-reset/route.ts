import { NextRequest } from "next/server";
import { withDurableRateLimit } from "@/lib/middleware/pg-rate-limit";
import {
  completePasswordResetHandler,
  requestPasswordResetHandler,
} from "@/domains/identity/handlers/password-reset";

export async function POST(request: NextRequest) {
  const rl = await withDurableRateLimit(request, "strict");
  if (rl) return rl;
  return requestPasswordResetHandler(request);
}

export async function PUT(request: NextRequest) {
  const rl = await withDurableRateLimit(request, "strict");
  if (rl) return rl;
  return completePasswordResetHandler(request);
}
