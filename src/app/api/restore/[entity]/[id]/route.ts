import { NextRequest } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { requireActiveSessionWriteAccess } from "@/lib/saas/request-guard";
import { restoreEntityHandler } from "@/domains/platform/handlers/restore";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ entity: string; id: string }> },
) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;
  const blocked = await requireActiveSessionWriteAccess(request);
  if (blocked) return blocked;

  const { entity, id } = await params;
  return restoreEntityHandler(request, entity, id);
}
