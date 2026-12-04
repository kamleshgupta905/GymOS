import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getEffectiveRoleForGym } from "@/lib/account-scope";
import {
  listGymsForUser,
  readExplicitGymIdFromRequest,
  readRequestedGymIdFromRequest,
  resolveGymIdForUser,
} from "@/lib/gym-scope";
import { ApiErrors } from "@/lib/api-handler";
import { isAccountAdminRole } from "@/lib/rbac/account-roles";
import { enforceGymWriteEntitlement } from "@/lib/saas/entitlements";
import {
  assertAccountPlanLimitInTx,
  SaasSubscriptionError,
} from "@/lib/saas/subscriptions";

const restoreBodySchema = z.object({}).passthrough();

type Entity = "member" | "bill" | "lead";

function parseEntity(value: string): Entity | null {
  if (value === "member" || value === "bill" || value === "lead") return value;
  return null;
}

export async function restoreEntityHandler(
  request: NextRequest,
  entityRaw: string,
  id: string,
) {
  const session = await auth();
  if (!session?.user?.id) return ApiErrors.unauthorized();
  if (session.user.mustChangePassword) {
    return ApiErrors.forbidden("Password change required");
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
  if (!gymId) return ApiErrors.badRequest("No gym selected");

  const accountMemberRole = await getEffectiveRoleForGym(session.user.id, gymId);
  if (
    !isAccountAdminRole({
      accountMemberRole,
      userRole: session.user.role,
    })
  ) {
    return ApiErrors.forbidden("Owner or Admin access required");
  }

  const entitlementBlock = await enforceGymWriteEntitlement({
    gymId,
    method: "POST",
    category: "GYM_OPERATIONAL_WRITE",
    isSuperAdmin: session.user.isSuperAdmin === true,
  });
  if (entitlementBlock) return entitlementBlock;

  const body = await request.json().catch(() => ({}));
  restoreBodySchema.parse(body);

  const entity = parseEntity(entityRaw);
  if (!entity) return ApiErrors.validationError("Unknown entity");

  if (entity === "member") {
    try {
      const outcome = await prisma.$transaction(async (tx) => {
        const existing = await tx.member.findFirst({
          where: { id, gymId },
          select: { id: true, deletedAt: true },
        });
        if (!existing) {
          return "NOT_FOUND" as const;
        }
        if (existing.deletedAt === null) {
          return "ALREADY_ACTIVE" as const;
        }

        await assertAccountPlanLimitInTx({
          tx,
          gymId,
          target: "members",
          isSuperAdmin: session.user.isSuperAdmin === true,
        });

        const updated = await tx.member.updateMany({
          where: { id, gymId, deletedAt: { not: null } },
          data: { deletedAt: null },
        });
        return updated.count > 0 ? ("RESTORED" as const) : ("NOT_FOUND" as const);
      });

      if (outcome === "NOT_FOUND") return ApiErrors.notFound("Member");
      return NextResponse.json({ success: true });
    } catch (error) {
      if (error instanceof SaasSubscriptionError) {
        return NextResponse.json(
          { success: false, error: error.message, code: error.code },
          { status: error.statusCode },
        );
      }
      throw error;
    }
  }

  if (entity === "bill") {
    const updated = await prisma.bill.updateMany({
      where: { id, gymId },
      data: { deletedAt: null },
    });
    if (!updated.count) return ApiErrors.notFound("Bill");
    return NextResponse.json({ success: true });
  }

  if (entity === "lead") {
    const updated = await prisma.lead.updateMany({
      where: { id, gymId },
      data: { deletedAt: null },
    });
    if (!updated.count) return ApiErrors.notFound("Lead");
    return NextResponse.json({ success: true });
  }

  return ApiErrors.validationError("Unknown entity");
}
