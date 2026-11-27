import { NextRequest } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { requireActiveSessionWriteAccess } from "@/lib/saas/request-guard";
import {
  createClassHandler,
  listClassesHandler,
} from "@/domains/classes/handlers/list-classes";

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;
  return listClassesHandler(request);
}

export async function POST(request: NextRequest) {
  const rl = withRateLimit(request, "moderate");
  if (rl) return rl;
  const blocked = await requireActiveSessionWriteAccess(request);
  if (blocked) return blocked;
  return createClassHandler(request);
}
