/**
 * Modified for GymOS Phase 1: Email-free password recovery.
 * - Zero outbound email (Resend/SMTP removed).
 * - Public recovery requests log an audit event and notify account admins in-app
 *   without exposing reset tokens to unauthenticated callers.
 * - Administrative recovery generates a single-use 15-minute SHA-256 hashed
 *   recovery link for an account user and writes an AuditLog; admins never view
 *   or handle user passwords.
 */
import { createHash, randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { ApiErrors } from "@/lib/api-handler";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { findUserByLoginIdentifier } from "@/lib/auth/provision-owner";
import { getAccountMemberRole } from "@/lib/account-scope";
import { isAccountAdminRole } from "@/lib/rbac/account-roles";
import {
  resolveAccountIdForRequest,
  userBelongsToAccount,
} from "@/lib/account-user-scope";

const RECOVERY_TOKEN_TTL_MS = 15 * 60 * 1000;

const requestSchema = z.object({
  contactNumber: z.string().min(3),
});

const adminRecoverySchema = z.object({
  targetUserId: z.string().min(1),
});

const resetSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export function hashRecoveryToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function requestPasswordResetHandler(request: NextRequest) {
  const parsed = await parseJsonBody(request, requestSchema);
  if (!parsed.ok) return parsed.response;

  const user = await findUserByLoginIdentifier(parsed.data.contactNumber);

  if (user && user.isActive) {
    await prisma.auditLog
      .create({
        data: {
          userId: user.id,
          action: "password_recovery_requested",
          entityType: "User",
          entityId: user.id,
          details: { channel: "in_app_admin_recovery" },
        },
      })
      .catch(() => {});
  }

  return NextResponse.json({
    success: true,
    message:
      "If an active account matches, contact your Gym Owner or Administrator for a single-use recovery link.",
  });
}

export async function issueAdminRecoveryHandler(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return ApiErrors.unauthorized();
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

  const parsed = await parseJsonBody(request, adminRecoverySchema);
  if (!parsed.ok) return parsed.response;

  const accountId = await resolveAccountIdForRequest(session.user.id, request);
  if (!accountId) {
    return ApiErrors.badRequest("No account context available.");
  }

  const accountMemberRole = await getAccountMemberRole(session.user.id, accountId);
  if (
    !isAccountAdminRole({
      accountMemberRole,
      userRole: session.user.role,
    })
  ) {
    return ApiErrors.forbidden("Admin access required");
  }

  const { targetUserId } = parsed.data;
  if (targetUserId === session.user.id) {
    return ApiErrors.validationError(
      "Use Account Settings to update your own password.",
    );
  }

  const inAccount = await userBelongsToAccount(targetUserId, accountId);
  if (!inAccount) {
    return ApiErrors.notFound("User");
  }

  const targetUser = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: {
      id: true,
      isActive: true,
      isSuperAdmin: true,
      contactNumber: true,
      name: true,
    },
  });
  if (!targetUser || !targetUser.isActive) {
    return ApiErrors.notFound("User");
  }
  if (targetUser.isSuperAdmin && !session.user.isSuperAdmin) {
    return ApiErrors.notFound("User");
  }

  const token = randomBytes(32).toString("hex");
  const tokenHash = hashRecoveryToken(token);
  const expiresAt = new Date(Date.now() + RECOVERY_TOKEN_TTL_MS);

  await prisma.$transaction([
    prisma.passwordResetToken.updateMany({
      where: { userId: targetUser.id, usedAt: null },
      data: { usedAt: new Date() },
    }),
    prisma.passwordResetToken.create({
      data: {
        userId: targetUser.id,
        accountId,
        issuedByUserId: session.user.id,
        purpose: "ADMIN_RECOVERY",
        tokenHash,
        expiresAt,
      },
    }),
    prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: "admin_password_recovery_issued",
        entityType: "User",
        entityId: targetUser.id,
        details: {
          accountId,
          targetContactNumber: targetUser.contactNumber,
          expiresAt: expiresAt.toISOString(),
        },
      },
    }),
  ]);

  return NextResponse.json({
    success: true,
    recoveryPath: `/reset-password?token=${token}`,
    expiresAt: expiresAt.toISOString(),
    message:
      "Single-use recovery link generated (valid 15 minutes). Share it securely; it cannot be viewed again.",
  });
}

export async function completePasswordResetHandler(request: NextRequest) {
  const parsed = await parseJsonBody(request, resetSchema);
  if (!parsed.ok) return parsed.response;

  const tokenHash = hashRecoveryToken(parsed.data.token);
  const now = new Date();
  const row = await prisma.passwordResetToken.findFirst({
    where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
  });
  if (!row) {
    return ApiErrors.validationError("Invalid or expired recovery token");
  }

  const bcrypt = await import("bcryptjs");
  const passwordHash = await bcrypt.hash(parsed.data.password, 12);

  const redeemed = await prisma.$transaction(async (tx) => {
    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: row.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) {
      return false;
    }

    await tx.user.update({
      where: { id: row.userId },
      data: {
        passwordHash,
        mustChangePassword: false,
        lastPasswordChange: now,
      },
    });
    await tx.auditLog.create({
      data: {
        userId: row.userId,
        action: "password_reset_completed",
        entityType: "User",
        entityId: row.userId,
        details: { method: "single_use_recovery_token" },
      },
    });
    return true;
  });

  if (!redeemed) {
    return ApiErrors.validationError("Invalid or expired recovery token");
  }

  return NextResponse.json({ success: true });
}
