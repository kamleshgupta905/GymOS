import { NextRequest } from "next/server";
import { memberReceipt } from "@/domains/member-auth/handlers/member-receipt";
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return memberReceipt(request, (await params).id);
}
