import { NextRequest, NextResponse } from "next/server";
import { getMemberHandler } from "@/domains/members/handlers/get-member";
import { updateMemberHandler } from "@/domains/members/handlers/update-member";
import { deleteMemberHandler } from "@/domains/members/handlers/delete-member";
import { getMemberQueries, getMemberService } from "@/domains/members/adapters";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { createLogger } from "@/lib/logger";
import { ApiErrors } from "@/lib/api-handler";
import { successResponse } from "@/lib/api-response";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import { mapPrismaKnownError } from "@/lib/prisma-errors";
import { BusinessRuleViolation } from "@/lib/crud-business-validation";

const logger = createLogger("api-members");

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
    const response = await getMemberHandler(request, { id }, getMemberQueries());
    if (!response.ok) return response;
    return successResponse(await response.json());
  } catch (error) {
    logger.error("Error fetching Member:", error as Error);
    return ApiErrors.internal("Failed to fetch member");
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;
  try {
    const { id } = await params;
    const authCtx = await requireAuthorizedGymContext(request, {
      permission: "canEditMembers",
      trainerMemberId: id,
    });
    if (authCtx instanceof NextResponse) return authCtx;
    return updateMemberHandler(request, { id }, getMemberService());
  } catch (error) {
    if (error instanceof BusinessRuleViolation) {
      return ApiErrors.businessRule(error.message, error.code);
    }
    const prismaError = mapPrismaKnownError(error);
    if (prismaError) return prismaError;
    logger.error("Error updating Member:", error as Error);
    return ApiErrors.internal("Failed to update member");
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;
  try {
    const { id } = await params;
    const authCtx = await requireAuthorizedGymContext(request, {
      permission: "canEditMembers",
      trainerMemberId: id,
    });
    if (authCtx instanceof NextResponse) return authCtx;
    return deleteMemberHandler(request, { id }, getMemberService());
  } catch (error) {
    if (error instanceof BusinessRuleViolation) {
      return ApiErrors.businessRule(error.message, error.code);
    }
    const prismaError = mapPrismaKnownError(error);
    if (prismaError) return prismaError;
    logger.error("Error deleting Member:", error as Error);
    return ApiErrors.internal("Failed to delete member");
  }
}
