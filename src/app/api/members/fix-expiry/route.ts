import type { NextRequest } from "next/server";
import { requireActiveSessionWriteAccess } from "@/lib/saas/request-guard";
import { fixMemberExpiryHandler } from "@/domains/members/handlers/fix-member-expiry";

export async function POST(request: NextRequest) {
  const blocked = await requireActiveSessionWriteAccess(request);
  if (blocked) return blocked;
  return fixMemberExpiryHandler(request);
}
