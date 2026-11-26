import type { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import {
  listGymsForUser,
  readExplicitGymIdFromRequest,
  readRequestedGymIdFromRequest,
  resolveGymIdForUser,
} from "@/lib/gym-scope";

export class GymContextError extends Error {
  readonly statusCode: 401 | 400 | 403;

  constructor(statusCode: 401 | 400 | 403, message: string) {
    super(message);
    this.name = "GymContextError";
    this.statusCode = statusCode;
  }
}

export type AuthenticatedGymContext = {
  gymId: string;
  userId: string;
};

/**
 * Resolves the active gym for the authenticated dashboard user from headers/cookies on the request.
 * Throws {@link GymContextError} when unauthenticated, forbidden for explicit gym, or no gym is available.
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
  return { gymId, userId: session.user.id };
}
