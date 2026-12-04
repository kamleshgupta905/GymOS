import type { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import {
  listGymsForUser,
  readExplicitGymIdFromRequest,
  readRequestedGymIdFromRequest,
  resolveGymIdForUser,
} from "@/lib/gym-scope";
import {
  assertServerActionEntitlement,
  SaasEntitlementError,
} from "@/lib/saas/entitlements";
import { prisma } from "@/lib/prisma";

export class GymContextError extends Error {
  readonly statusCode: 401 | 400 | 402 | 403;
  readonly code?: string;

  constructor(statusCode: 401 | 400 | 402 | 403, message: string, code?: string) {
    super(message);
    this.name = "GymContextError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export type AuthenticatedGymContext = {
  gymId: string;
  userId: string;
  isSuperAdmin: boolean;
};

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Resolves the active gym for the authenticated dashboard user from headers/cookies on the request.
 * Enforces D4 subscription/trial write entitlement on mutating HTTP methods.
 */
export async function getGymContext(req: NextRequest): Promise<AuthenticatedGymContext> {
  const session = await auth();
  if (!session?.user?.id) {
    throw new GymContextError(401, "Authentication required");
  }
  if (session.user.mustChangePassword) {
    throw new GymContextError(403, "Password change required");
  }

  const explicitGymId = readExplicitGymIdFromRequest(req);
  if (explicitGymId) {
    const allowedGyms = await listGymsForUser(session.user.id, req);
    if (!allowedGyms.some((g) => g.id === explicitGymId)) {
      throw new GymContextError(403, "Access denied for requested gym");
    }
  }

  const gymId = await resolveGymIdForUser(
    session.user.id,
    readRequestedGymIdFromRequest(req),
    req,
  );
  if (!gymId) {
    throw new GymContextError(400, "No gym selected or account has no locations.");
  }

  if (!READ_METHODS.has(req.method.toUpperCase())) {
    const gym = await prisma.gym.findUnique({
      where: { id: gymId },
      select: { accountId: true },
    });
    if (!gym?.accountId) {
      throw new GymContextError(
        403,
        "Workspace account not linked to gym",
        "WORKSPACE_REQUIRED",
      );
    }
    try {
      await assertServerActionEntitlement({
        accountId: gym.accountId,
        category: "GYM_OPERATIONAL_WRITE",
        isSuperAdmin: session.user.isSuperAdmin === true,
      });
    } catch (error) {
      if (error instanceof SaasEntitlementError) {
        throw new GymContextError(
          error.statusCode === 402 ? 402 : 403,
          error.message,
          error.code,
        );
      }
      throw error;
    }
  }

  return { gymId, userId: session.user.id, isSuperAdmin: session.user.isSuperAdmin === true };
}
