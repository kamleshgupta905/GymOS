import { NextRequest } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { requireActiveSessionWriteAccess } from "@/lib/saas/request-guard";
import { sendWhatsappTemplateHandler } from "@/domains/communications/handlers/send-whatsapp-template";

export async function POST(request: NextRequest) {
  const rl = withRateLimit(request, "whatsappSend");
  if (rl) return rl;
  const blocked = await requireActiveSessionWriteAccess(request);
  if (blocked) return blocked;
  return sendWhatsappTemplateHandler(request);
}
