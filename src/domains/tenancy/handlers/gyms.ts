import { NextRequest, NextResponse } from "next/server";
import type { Session } from "next-auth";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { ApiErrors } from "@/lib/api-handler";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { ACCOUNT_HEADER_NAME } from "@/lib/account-constants";
import {
  readRequestedAccountIdFromRequest,
  resolveAccountIdForUser,
} from "@/lib/account-scope";
import { listGymsForUser } from "@/lib/gym-scope";
import { prisma } from "@/lib/prisma";
import { enforceAccountOperation } from "@/lib/saas/entitlements";
import {
  createGymBranchForAccount,
  SaasSubscriptionError,
} from "@/lib/saas/subscriptions";
import {
  appendSlugSuffix,
  buildAutoGymSlugBase,
} from "@/lib/tenancy/slug-validation";
import { buildCanonicalGymPath } from "@/lib/tenancy/tenant-router";

export const createGymBranchSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Branch name must be at least 2 characters")
      .max(100, "Branch name must be at most 100 characters"),
    slug: z.string().trim().min(1).max(80).optional(),
    address: z.string().trim().max(300).nullable().optional(),
    phone: z.string().trim().max(30).nullable().optional(),
  })
  .strict();

export async function listGymsHandler(_request: Request, session: Session) {
  const gyms = await listGymsForUser(session.user.id);
  return NextResponse.json({ gyms });
}

async function resolveUniqueBranchSlug(name: string): Promise<string> {
  const base = buildAutoGymSlugBase(name);
  for (let attempt = 0; attempt < 6; attempt++) {
    const candidate = attempt === 0 ? base : appendSlugSuffix(base);
    const existing = await prisma.gym.findFirst({
      where: {
        OR: [{ slug: candidate }, { publicBookSlug: candidate }],
      },
      select: { id: true },
    });
    if (!existing) {
      return candidate;
    }
  }
  return appendSlugSuffix(base);
}

/**
 * POST /api/gyms — Creates an additional branch location inside the authenticated
 * account OWNER/ADMIN's active workspace, strictly gated by D4 write entitlement
 * and atomic plan `maxLocations` capacity. Never grants Super Admin cross-tenant bypass.
 */
export async function createGymBranchHandler(request: NextRequest) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;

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

  const parsed = await parseJsonBody(request, createGymBranchSchema);
  if (!parsed.ok) return parsed.response;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      isActive: true,
      isSuperAdmin: true,
      role: true,
      accountId: true,
    },
  });
  if (!user?.isActive) {
    return ApiErrors.unauthorized("Account is inactive");
  }

  // Explicit x-account-id header must never silently fall back to a different workspace.
  const explicitAccountHeader = request.headers.get(ACCOUNT_HEADER_NAME)?.trim() || null;
  const accountId =
    explicitAccountHeader ??
    (await resolveAccountIdForUser(
      user.id,
      readRequestedAccountIdFromRequest(request),
    ));

  if (!accountId) {
    return NextResponse.json(
      {
        success: false,
        error: "Workspace account is required before creating branches",
        code: "WORKSPACE_REQUIRED",
      },
      { status: 403 },
    );
  }

  const membership = await prisma.accountMembership.findUnique({
    where: { userId_accountId: { userId: user.id, accountId } },
    select: { role: true, gymId: true, isActive: true },
  });

  let authorizedRole: "OWNER" | "ADMIN" | null = null;
  if (membership) {
    if (
      membership.isActive &&
      membership.gymId === null &&
      (membership.role === "OWNER" || membership.role === "ADMIN")
    ) {
      authorizedRole = membership.role;
    }
  } else {
    // Legacy single-account owner fallback only when zero AccountMemberships exist
    const anyMembership = await prisma.accountMembership.findFirst({
      where: { userId: user.id },
      select: { id: true },
    });
    if (!anyMembership && user.accountId === accountId && user.role === "ADMIN") {
      authorizedRole = "ADMIN";
    }
  }

  if (!authorizedRole) {
    return ApiErrors.forbidden(
      "Only account Owners or account-level Admins can create branch locations",
    );
  }

  const blocked = await enforceAccountOperation({
    accountId,
    category: "GYM_OPERATIONAL_WRITE",
    isSuperAdmin: user.isSuperAdmin === true,
    accountMemberRole: authorizedRole,
  });
  if (blocked) return blocked;

  try {
    const slug = parsed.data.slug
      ? parsed.data.slug
      : await resolveUniqueBranchSlug(parsed.data.name);

    const created = await createGymBranchForAccount({
      accountId,
      name: parsed.data.name,
      slug,
      address: parsed.data.address ?? null,
      phone: parsed.data.phone ?? null,
      actorUserId: user.id,
      isSuperAdmin: user.isSuperAdmin === true,
    });

    return NextResponse.json(
      {
        ok: true,
        gym: {
          id: created.id,
          accountId: created.accountId,
          name: created.name,
          slug: created.slug,
          publicBookSlug: created.publicBookSlug,
          address: created.address,
          phone: created.phone,
          canonicalPath: created.slug ? buildCanonicalGymPath(created.slug) : null,
        },
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof SaasSubscriptionError) {
      return NextResponse.json(
        {
          success: false,
          error: error.message,
          code: error.code,
        },
        { status: error.statusCode },
      );
    }
    throw error;
  }
}
