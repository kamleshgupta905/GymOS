import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hash } from "bcryptjs";
import { AccountMemberRole, Role } from "@prisma/client";
import { auth } from "@/lib/auth";
import { cachedJson } from "@/lib/api-cache";
import { prisma } from "@/lib/prisma";
import { ApiErrors } from "@/lib/api-handler";
import { generateSecurePassword } from "@/lib/password-generator";
import { createLogger } from "@/lib/logger";
import { getAccountMemberRole } from "@/lib/account-scope";
import { isAccountAdminRole } from "@/lib/rbac/account-roles";
import {
  listUserIdsForAccount,
  resolveAccountIdForRequest,
} from "@/lib/account-user-scope";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { enforceAccountOperation } from "@/lib/saas/entitlements";

const logger = createLogger("api-users");

const mutatingBodySchema = z
  .object({
    contactNumber: z.string().min(3),
    name: z.string().min(1).max(100),
    role: z.nativeEnum(Role).optional(),
    accountRole: z.nativeEnum(AccountMemberRole).optional(),
    gymId: z.string().uuid().optional().nullable(),
    isActive: z.boolean().optional(),
  })
  .strict();

export async function listUsersHandler(request: NextRequest) {
  try {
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

    const accountId = await resolveAccountIdForRequest(session.user.id, request);
    if (!accountId) {
      return ApiErrors.badRequest("No account context available.");
    }

    const actorRole = await getAccountMemberRole(session.user.id, accountId);
    if (
      !isAccountAdminRole({
        accountMemberRole: actorRole,
        userRole: session.user.role,
      })
    ) {
      return ApiErrors.forbidden("Admin access required");
    }

    const userIds = await listUserIdsForAccount(accountId);
    if (userIds.length === 0) {
      return cachedJson([]);
    }

    const users = await prisma.user.findMany({
      where: {
        id: { in: userIds },
        ...(session.user.isSuperAdmin ? {} : { isSuperAdmin: false }),
      },
      select: {
        id: true,
        contactNumber: true,
        name: true,
        role: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return cachedJson(users);
  } catch (error) {
    logger.error("Failed to fetch users", error as Error);
    return ApiErrors.internal("Failed to fetch users");
  }
}

export async function createUserHandler(request: NextRequest) {
  try {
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

    const accountId = await resolveAccountIdForRequest(session.user.id, request);
    if (!accountId) {
      return ApiErrors.badRequest("No account context available.");
    }

    const actorRole = await getAccountMemberRole(session.user.id, accountId);
    if (
      !isAccountAdminRole({
        accountMemberRole: actorRole,
        userRole: session.user.role,
      })
    ) {
      return ApiErrors.forbidden("Admin access required");
    }

    const blocked = await enforceAccountOperation({
      accountId,
      category: "GYM_OPERATIONAL_WRITE",
      isSuperAdmin: session.user.isSuperAdmin === true,
      accountMemberRole: actorRole,
    });
    if (blocked) return blocked;

    const parsedBody = await parseJsonBody(request, mutatingBodySchema);
    if (!parsedBody.ok) return parsedBody.response;
    const { contactNumber, name, role, accountRole, gymId, isActive = true } =
      parsedBody.data;

    const targetAccountRole: AccountMemberRole =
      accountRole ?? (role === Role.ADMIN ? "ADMIN" : "STAFF");

    if (
      targetAccountRole === "OWNER" &&
      actorRole !== "OWNER" &&
      !session.user.isSuperAdmin
    ) {
      return ApiErrors.forbidden("Only an Account Owner can assign the OWNER role");
    }

    if (gymId) {
      const gym = await prisma.gym.findFirst({
        where: { id: gymId, accountId },
        select: { id: true },
      });
      if (!gym) {
        return ApiErrors.validationError("Invalid gymId for this account");
      }
    }

    const existingUser = await prisma.user.findUnique({
      where: { contactNumber },
    });

    if (existingUser) {
      return ApiErrors.validationError("User with this contact number already exists");
    }

    const generatedPassword = generateSecurePassword();
    const passwordHash = await hash(generatedPassword, 12);

    logger.info("Creating new user with generated password", {
      contactNumber,
      name,
      role: role ?? (targetAccountRole === "OWNER" || targetAccountRole === "ADMIN" ? Role.ADMIN : Role.SUB_ADMIN),
      accountRole: targetAccountRole,
    });

    const user = await prisma.user.create({
      data: {
        contactNumber,
        passwordHash,
        mustChangePassword: true,
        name,
        role:
          role ??
          (targetAccountRole === "OWNER" || targetAccountRole === "ADMIN"
            ? Role.ADMIN
            : Role.SUB_ADMIN),
        isActive,
        accountId,
        AccountMembership: {
          create: {
            accountId,
            gymId: gymId ?? null,
            role: targetAccountRole,
            isActive: true,
          },
        },
      },
      select: {
        id: true,
        contactNumber: true,
        name: true,
        role: true,
        isActive: true,
        mustChangePassword: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    logger.info("User created successfully", {
      userId: user.id,
      contactNumber: user.contactNumber,
    });

    return NextResponse.json(
      {
        ...user,
        temporaryPassword: generatedPassword,
        message: "User created. Share this password securely - it will only be shown once.",
      },
      { status: 201 },
    );
  } catch (error) {
    logger.error("Error creating user:", error as Error);
    return ApiErrors.internal("Failed to create user");
  }
}
