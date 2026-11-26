import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ApiErrors } from "@/lib/api-handler";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { prisma } from "@/lib/prisma";
import { PermissionError, requirePermission } from "@/lib/permissions";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import {
  assignDietPlan,
  getDietPlanAssignment,
} from "@/domains/members/diet-plan";

const assignSchema = z.object({
  title: z.string().min(1).max(200),
  linkUrl: z.string().url().optional(),
  notes: z.string().max(500).optional(),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;

  try {
    const { id } = await params;
    const authCtx = await requireAuthorizedGymContext(request, {
      permission: "canViewMembers",
      trainerMemberId: id,
    });
    if (authCtx instanceof NextResponse) return authCtx;
    const { gymId } = authCtx;

    const member = await prisma.member.findFirst({
      where: { id, gymId },
      select: { id: true },
    });
    if (!member) return ApiErrors.notFound("Member");

    const assignment = await getDietPlanAssignment(gymId, id);
    return NextResponse.json({ assignment });
  } catch {
    return ApiErrors.internal("Failed to load diet plan");
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = withRateLimit(request, "moderate");
  if (rl) return rl;

  try {
    const { id } = await params;
    const authCtx = await requireAuthorizedGymContext(request, {
      trainerMemberId: id,
    });
    if (authCtx instanceof NextResponse) return authCtx;
    const { session, gymId, accountMemberRole, isTrainer } = authCtx;

    if (!isTrainer) {
      try {
        requirePermission(session, "canEditMembers", accountMemberRole);
      } catch (error) {
        if (error instanceof PermissionError) {
          return ApiErrors.permissionDenied("canEditMembers");
        }
        throw error;
      }
    }

    const member = await prisma.member.findFirst({
      where: { id, gymId },
      select: { id: true },
    });
    if (!member) return ApiErrors.notFound("Member");

    const parsed = await parseJsonBody(request, assignSchema);
    if (!parsed.ok) return parsed.response;

    const assignment = await assignDietPlan(gymId, id, parsed.data);
    return NextResponse.json({ assignment }, { status: 201 });
  } catch {
    return ApiErrors.internal("Failed to assign diet plan");
  }
}
