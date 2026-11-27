import { NextRequest, NextResponse } from "next/server";
import type { AccountMemberRole } from "@prisma/client";
import type { Session } from "next-auth";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ApiErrors } from "@/lib/api-handler";
import { getEffectiveRoleForGym } from "@/lib/account-scope";
import {
  listGymsForUser,
  readExplicitGymIdFromRequest,
  readRequestedGymIdFromRequest,
  resolveGymIdForUser,
} from "@/lib/gym-scope";
import { PermissionError, requirePermission, type Permission } from "@/lib/permissions";
import { isAccountAdminRole } from "@/lib/rbac/account-roles";
import { enforceGymWriteEntitlement } from "@/lib/saas/entitlements";
import type { SaasOperationCategory } from "@/lib/saas/policy";

export type AuthorizedGymContext = {
  session: Session;
  gymId: string;
  accountMemberRole: AccountMemberRole | null;
  isTrainer: boolean;
};

export async function trainerHasAssignedMember(
  gymId: string,
  trainerId: string,
  memberId: string,
): Promise<boolean> {
  const link = await prisma.trainerClient.findFirst({
    where: {
      gymId,
      trainerId,
      memberId,
      isActive: true,
    },
    select: { id: true },
  });
  return Boolean(link);
}

export async function requireAuthorizedGymContext(
  request: NextRequest,
  options: {
    permission?: Permission;
    adminOnly?: boolean;
    trainerMemberId?: string;
    allowSuperAdminBypassGym?: boolean;
    operationCategory?: SaasOperationCategory;
    skipEntitlementCheck?: boolean;
  } = {},
): Promise<AuthorizedGymContext | NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return ApiErrors.unauthorized();
  }

  if (session.user.mustChangePassword) {
    return NextResponse.json(
      {
        success: false,
        error: "Password change required before accessing this resource",
        code: "PASSWORD_CHANGE_REQUIRED",
      },
      { status: 403 },
    );
  }

  const explicitGymId = readExplicitGymIdFromRequest(request);
  if (explicitGymId) {
    const allowedGyms = await listGymsForUser(session.user.id, request);
    if (!allowedGyms.some((g) => g.id === explicitGymId)) {
      return ApiErrors.forbidden("Access denied for requested gym");
    }
  }

  const gymId = await resolveGymIdForUser(
    session.user.id,
    readRequestedGymIdFromRequest(request),
    request,
  );
  if (!gymId) {
    return ApiErrors.badRequest("No gym selected or account has no locations.");
  }

  const accountMemberRole = await getEffectiveRoleForGym(session.user.id, gymId);

  if (
    options.adminOnly &&
    !isAccountAdminRole({
      accountMemberRole,
      userRole: session.user.role,
    })
  ) {
    return ApiErrors.forbidden("Admin access required");
  }

  if (options.permission) {
    try {
      requirePermission(session, options.permission, accountMemberRole);
    } catch (error) {
      if (error instanceof PermissionError) {
        return ApiErrors.permissionDenied(options.permission);
      }
      throw error;
    }
  }

  const isTrainer = accountMemberRole === "TRAINER";
  if (isTrainer && options.trainerMemberId) {
    const assigned = await trainerHasAssignedMember(
      gymId,
      session.user.id,
      options.trainerMemberId,
    );
    if (!assigned) {
      return ApiErrors.forbidden("Trainers can only access assigned clients");
    }
  }

  if (!options.skipEntitlementCheck) {
    const entitlementBlock = await enforceGymWriteEntitlement({
      gymId,
      method: request.method,
      category: options.operationCategory,
      isSuperAdmin: session.user.isSuperAdmin === true,
    });
    if (entitlementBlock) {
      return entitlementBlock;
    }
  }

  return {
    session,
    gymId,
    accountMemberRole,
    isTrainer,
  };
}
