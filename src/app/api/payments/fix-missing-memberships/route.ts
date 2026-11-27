import type { NextRequest } from "next/server";
import { requireActiveSessionWriteAccess } from "@/lib/saas/request-guard";
import { fixMissingMembershipsHandler } from "@/domains/payments/handlers/fix-missing-memberships";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const blocked = await requireActiveSessionWriteAccess(request);
  if (blocked) return blocked;
  return fixMissingMembershipsHandler(request);
}
