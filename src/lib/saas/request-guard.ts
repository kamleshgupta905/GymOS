/**
 * Request-level wrapper for Phase D4 subscription/trial write enforcement.
 * Kept separate from `entitlements.ts` so `entitlements.ts` stays free of NextAuth request imports.
 */
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  readRequestedAccountIdFromRequest,
  resolveAccountIdForUser,
} from "@/lib/account-scope";
import {
  readRequestedGymIdFromRequest,
  resolveGymIdForUser,
} from "@/lib/gym-scope";
import {
  enforceAccountOperation,
  enforceGymWriteEntitlement,
} from "./entitlements";
import type { SaasOperationCategory } from "./policy";

export async function requireActiveSessionWriteAccess(
  request: NextRequest,
  category: SaasOperationCategory = "GYM_OPERATIONAL_WRITE",
): Promise<NextResponse | null> {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return null;
  }

  const session = await auth();
  if (!session?.user?.id) {
    return null;
  }

  const gymId = await resolveGymIdForUser(
    session.user.id,
    readRequestedGymIdFromRequest(request),
    request,
  );
  if (gymId) {
    return enforceGymWriteEntitlement({
      gymId,
      method,
      category,
      isSuperAdmin: session.user.isSuperAdmin === true,
    });
  }

  const accountId = await resolveAccountIdForUser(
    session.user.id,
    readRequestedAccountIdFromRequest(request),
  );
  if (accountId) {
    return enforceAccountOperation({
      accountId,
      category,
      isSuperAdmin: session.user.isSuperAdmin === true,
    });
  }

  if (
    category !== "AUTHENTICATION" &&
    category !== "SUPPORT" &&
    category !== "SUPER_ADMIN_FINANCIAL_ACTION" &&
    session.user.isSuperAdmin !== true
  ) {
    return NextResponse.json(
      {
        success: false,
        error: "Workspace account is required before performing this mutation",
        code: "WORKSPACE_REQUIRED",
      },
      { status: 403 },
    );
  }

  return null;
}
