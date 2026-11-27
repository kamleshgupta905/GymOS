import { NextRequest } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { requireActiveSessionWriteAccess } from "@/lib/saas/request-guard";
import { assistantChatHandler } from "@/domains/platform/assistant/handler";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  const rl = withRateLimit(request, "moderate");
  if (rl) return rl;
  const blocked = await requireActiveSessionWriteAccess(request);
  if (blocked) return blocked;
  return assistantChatHandler(request);
}
