import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { noStoreJson } from "@/lib/api-cache";
import { listMembersHandler } from "@/domains/members/handlers/list-members";
import { admitMemberHandler } from "@/domains/members/handlers/admit-member";
import { getMemberQueries } from "@/domains/members/adapters";
import { toApiListMember } from "@/domains/members/mappers/to-api-list-member";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { createLogger } from "@/lib/logger";
import { ApiErrors } from "@/lib/api-handler";
import { successResponse } from "@/lib/api-response";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import { mapPrismaKnownError } from "@/lib/prisma-errors";
import { BusinessRuleViolation } from "@/lib/crud-business-validation";
import { SaasSubscriptionError } from "@/lib/saas/subscriptions";

const logger = createLogger("api-members");

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;

  try {
    const authCtx = await requireAuthorizedGymContext(request, {
      permission: "canViewMembers",
    });
    if (authCtx instanceof NextResponse) return authCtx;

    const response = await listMembersHandler(
      request,
      getMemberQueries(),
      authCtx.isTrainer ? authCtx.session.user.id : undefined,
    );
    if (!response.ok) {
      return response;
    }
    const result = await response.json();
    if (!("pagination" in result)) {
      return noStoreJson(result);
    }
    return noStoreJson({
      members: result.members.map(toApiListMember),
      pagination: result.pagination,
    });
  } catch (error) {
    logger.error("Failed to fetch members", error as Error);
    return ApiErrors.internal("Failed to fetch members");
  }
}

export async function POST(request: NextRequest) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;

  try {
    const authCtx = await requireAuthorizedGymContext(request, {
      permission: "canEditMembers",
    });
    if (authCtx instanceof NextResponse) return authCtx;

    const response = await admitMemberHandler(request);
    const data = await response.json().catch(() => ({}));

    if (response.status === 201) {
      return successResponse(data, 201);
    }
    if (response.status === 409) {
      return successResponse(data, 409);
    }
    if (!response.ok) {
      return NextResponse.json(data, { status: response.status });
    }
    return successResponse(data, response.status);
  } catch (error) {
    if (error instanceof SaasSubscriptionError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.statusCode },
      );
    }
    if (error instanceof z.ZodError) {
      return ApiErrors.validationError(
        error.issues[0]?.message || "Please check the entered fields",
        error.issues,
      );
    }
    if (error instanceof BusinessRuleViolation) {
      return ApiErrors.businessRule(error.message, error.code);
    }
    const prismaError = mapPrismaKnownError(error);
    if (prismaError) {
      return prismaError;
    }
    logger.error("Failed to create member", error as Error);
    return ApiErrors.internal("Failed to create member");
  }
}
