import { NextRequest, NextResponse } from "next/server";
import { cachedJson } from "@/lib/api-cache";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import { getDashboardCollectionStats } from "../adapters/dashboard-collections-queries";

export async function dashboardCollectionsHandler(request: NextRequest) {
  const context = await requireAuthorizedGymContext(request, {
    permission: "canViewReports",
  });
  if (context instanceof NextResponse) return context;
  return cachedJson(await getDashboardCollectionStats(context.gymId));
}
