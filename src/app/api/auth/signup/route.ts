import { NextRequest } from "next/server";
import { withDurableRateLimit } from "@/lib/middleware/pg-rate-limit";
import { signupHandler } from "@/domains/identity/handlers/signup";

export async function POST(request: NextRequest) {
  const rl = await withDurableRateLimit(request, "strict");
  if (rl) return rl;
  return signupHandler(request);
}
