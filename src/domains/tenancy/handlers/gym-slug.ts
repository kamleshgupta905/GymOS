import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ApiErrors } from "@/lib/api-handler";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import {
  checkGymSlugAvailability,
  GymSlugError,
  updateGymSlugForOwner,
} from "@/lib/tenancy/slug-service";
import { buildCanonicalGymPath } from "@/lib/tenancy/tenant-router";

const ALLOWED_SLUG_CHECK_ROLES = new Set(["OWNER", "ADMIN", "MANAGER"]);

export const updateGymSlugSchema = z
  .object({
    slug: z.string().trim().min(1, "Slug is required").max(80),
  })
  .strict();

export async function getGymSlugHandler(request: NextRequest) {
  const rl = withRateLimit(request, "moderate");
  if (rl) return rl;

  const ctx = await requireAuthorizedGymContext(request);
  if (ctx instanceof NextResponse) return ctx;

  if (!ctx.accountMemberRole || !ALLOWED_SLUG_CHECK_ROLES.has(ctx.accountMemberRole)) {
    return ApiErrors.forbidden("Insufficient permissions to check workspace slug");
  }

  const rawSlug = request.nextUrl.searchParams.get("slug") ?? "";
  const availability = await checkGymSlugAvailability(rawSlug, ctx.gymId);
  return NextResponse.json(availability, {
    status: availability.ok ? 200 : 400,
  });
}

export async function patchGymSlugHandler(request: NextRequest) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;

  const ctx = await requireAuthorizedGymContext(request);
  if (ctx instanceof NextResponse) return ctx;

  const parsed = await parseJsonBody(request, updateGymSlugSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const updated = await updateGymSlugForOwner({
      actorUserId: ctx.session.user.id,
      gymId: ctx.gymId,
      requestedSlug: parsed.data.slug,
    });

    return NextResponse.json({
      ok: true,
      gym: {
        id: updated.id,
        name: updated.name,
        slug: updated.slug,
        publicBookSlug: updated.publicBookSlug,
        canonicalPath: buildCanonicalGymPath(updated.slug),
      },
    });
  } catch (error) {
    if (error instanceof GymSlugError) {
      switch (error.code) {
        case "UNAUTHORIZED":
          return ApiErrors.unauthorized(error.message);
        case "FORBIDDEN":
          return ApiErrors.forbidden(error.message);
        case "GYM_NOT_FOUND":
          return ApiErrors.notFound("Gym");
        case "SLUG_TAKEN":
          return ApiErrors.conflict(error.message);
        case "INVALID_SLUG":
        case "RESERVED_SLUG":
          return ApiErrors.validationError(error.message);
      }
    }
    throw error;
  }
}
