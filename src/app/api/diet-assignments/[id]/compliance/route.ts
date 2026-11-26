import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ApiErrors, successResponse } from "@/lib/api-response";
import { PermissionError, requirePermission } from "@/lib/permissions";
import {
  requireAuthorizedGymContext,
  trainerHasAssignedMember,
} from "@/lib/rbac/route-guard";
import {
  getDietAssignmentInGym,
  markDietComplianceChecked,
} from "@/domains/members/diet-plan";

const complianceBodySchema = z.object({}).strict().optional();

/** E-061: mark diet plan compliance check-in for a member. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rawBody = await request.text();
  if (rawBody.trim()) {
    try {
      const parsed = complianceBodySchema.safeParse(JSON.parse(rawBody));
      if (!parsed.success) {
        return ApiErrors.validationError("Invalid request body");
      }
    } catch {
      return ApiErrors.validationError("Invalid JSON body");
    }
  }

  const authCtx = await requireAuthorizedGymContext(request);
  if (authCtx instanceof NextResponse) return authCtx;
  const { session, gymId, accountMemberRole, isTrainer } = authCtx;

  const { id } = await params;
  const assignment = await getDietAssignmentInGym(gymId, id);
  if (!assignment) {
    return ApiErrors.notFound("Diet assignment");
  }

  if (isTrainer) {
    const assigned = await trainerHasAssignedMember(
      gymId,
      session.user.id,
      assignment.memberId,
    );
    if (!assigned) {
      return ApiErrors.forbidden("Trainers can only access assigned clients");
    }
  } else {
    try {
      requirePermission(session, "canEditMembers", accountMemberRole);
    } catch (error) {
      if (error instanceof PermissionError) {
        return ApiErrors.forbidden();
      }
      throw error;
    }
  }

  const updated = await markDietComplianceChecked(gymId, id);

  return successResponse({ assignment: updated });
}
