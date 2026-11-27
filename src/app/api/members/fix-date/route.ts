import type { NextRequest } from "next/server";
import { requireActiveSessionWriteAccess } from "@/lib/saas/request-guard";
import { fixMemberDateHandler } from "@/domains/members/handlers/fix-member-date";

export async function POST(request: NextRequest) {
  const blocked = await requireActiveSessionWriteAccess(request);
  if (blocked) return blocked;
  return fixMemberDateHandler(request);
}
