import type { NextRequest } from "next/server";
import { requireActiveSessionWriteAccess } from "@/lib/saas/request-guard";
import { deduplicatePaymentsHandler } from "@/domains/payments/handlers/deduplicate-payments";

export async function POST(request: NextRequest) {
  const blocked = await requireActiveSessionWriteAccess(request);
  if (blocked) return blocked;
  return deduplicatePaymentsHandler(request);
}
