import { NextRequest } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { requireActiveSessionWriteAccess } from "@/lib/saas/request-guard";
import { whatsappInitializeHandler } from "@/domains/communications/handlers/whatsapp-initialize";

export async function POST(request: NextRequest) {
  const rl = withRateLimit(request, "whatsappSession");
  if (rl) return rl;
  const blocked = await requireActiveSessionWriteAccess(request);
  if (blocked) return blocked;
  return whatsappInitializeHandler();
}
