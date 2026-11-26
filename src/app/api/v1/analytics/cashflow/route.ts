import { NextRequest, NextResponse } from "next/server";
import { cashflowHandler } from "@/domains/analytics/handlers/cashflow";
import { verifyPublicApiKey } from "@/lib/security/public-api-key";

export async function GET(request: NextRequest) {
  if (!verifyPublicApiKey(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return cashflowHandler(request);
}
