import type { NextRequest } from "next/server";
import type { Session } from "next-auth";
import { NextResponse } from "next/server";
import {
  readRequestedGymIdFromRequest,
  resolveGymIdForUser,
} from "@/lib/gym-scope";
import { enforceGymWriteEntitlement } from "@/lib/saas/entitlements";
import type { SaasOperationCategory } from "@/lib/saas/policy";

export async function getApiGymId(
  session: Session,
  request: NextRequest,
): Promise<string | null> {
  return resolveGymIdForUser(
    session.user.id,
    readRequestedGymIdFromRequest(request),
    request,
  );
}

/** Resolves gym for the session or returns a 403/402 JSON response (enforces D4 on mutations). */
export async function requireApiGymId(
  session: Session,
  request: NextRequest,
  options?: { operationCategory?: SaasOperationCategory; skipEntitlementCheck?: boolean },
): Promise<string | NextResponse> {
  const gymId = await getApiGymId(session, request);
  if (!gymId) {
    return NextResponse.json(
      { success: false, error: "No gym access", code: "GYM_FORBIDDEN" },
      { status: 403 },
    );
  }
  if (!options?.skipEntitlementCheck) {
    const blocked = await enforceGymWriteEntitlement({
      gymId,
      method: request.method,
      category: options?.operationCategory,
      isSuperAdmin: session.user.isSuperAdmin === true,
    });
    if (blocked) return blocked;
  }
  return gymId;
}
