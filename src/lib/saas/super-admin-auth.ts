/**
 * GymOS Phase D7: Strict Super Admin Authorization Guard.
 *
 * Security invariants:
 * - Requires live session + live DB lookup asserting `User.isSuperAdmin === true && isActive === true`.
 * - Never grants Super Admin based on email allowlists or tenant ADMIN/OWNER role.
 */
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ApiErrors } from "@/lib/api-handler";

export type SuperAdminActor = {
  userId: string;
  name: string;
  email: string | null;
};

export async function getActiveSuperAdminActor(): Promise<SuperAdminActor | null> {
  const session = await auth();
  if (!session?.user?.id || session.user.mustChangePassword) {
    return null;
  }
  const actor = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      name: true,
      email: true,
      isActive: true,
      isSuperAdmin: true,
    },
  });
  if (!actor || !actor.isActive || !actor.isSuperAdmin) {
    return null;
  }
  return {
    userId: actor.id,
    name: actor.name,
    email: actor.email,
  };
}

export async function requireSuperAdminApi(): Promise<SuperAdminActor | NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return ApiErrors.unauthorized();
  }
  if (session.user.mustChangePassword) {
    return ApiErrors.forbidden("Password change required");
  }

  const actor = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      name: true,
      email: true,
      isActive: true,
      isSuperAdmin: true,
    },
  });
  if (!actor || !actor.isActive || !actor.isSuperAdmin) {
    return ApiErrors.forbidden("Super Admin access required");
  }

  return {
    userId: actor.id,
    name: actor.name,
    email: actor.email,
  };
}
