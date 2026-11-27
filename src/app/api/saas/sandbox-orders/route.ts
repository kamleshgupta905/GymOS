import { NextRequest } from "next/server";
import { withDurableRateLimit } from "@/lib/middleware/pg-rate-limit";
import {
  createSandboxOrderHandler,
  listSandboxOrdersHandler,
} from "@/domains/platform/saas/sandbox-handlers";

export async function GET(request: NextRequest) {
  const rl = await withDurableRateLimit(request, "lenient");
  if (rl) return rl;
  return listSandboxOrdersHandler(request);
}

export async function POST(request: NextRequest) {
  const rl = await withDurableRateLimit(request, "strict");
  if (rl) return rl;
  return createSandboxOrderHandler(request);
}
