import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { compare, hash } from "bcryptjs";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ApiErrors } from "@/lib/api-handler";
import { parseJsonBody } from "@/lib/security/parse-json-body";

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required"),
    newPassword: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .max(128, "Password too long"),
  })
  .strict();

export async function changePasswordHandler(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return ApiErrors.unauthorized();
  }

  const parsed = await parseJsonBody(request, changePasswordSchema);
  if (!parsed.ok) return parsed.response;

  const { currentPassword, newPassword } = parsed.data;
  if (currentPassword === newPassword) {
    return ApiErrors.validationError(
      "New password must be different from current password",
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      isActive: true,
      passwordHash: true,
      mustChangePassword: true,
    },
  });

  if (!user || !user.isActive) {
    return ApiErrors.unauthorized();
  }

  if (!user.passwordHash) {
    return ApiErrors.validationError(
      "Password login is not enabled for this account",
    );
  }

  const valid = await compare(currentPassword, user.passwordHash);
  if (!valid) {
    return ApiErrors.validationError("Current password is incorrect");
  }

  const passwordHash = await hash(newPassword, 12);
  const now = new Date();

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        mustChangePassword: false,
        lastPasswordChange: now,
      },
    }),
    prisma.auditLog.create({
      data: {
        userId: user.id,
        action: "password_changed",
        entityType: "User",
        entityId: user.id,
        details: {
          wasForced: user.mustChangePassword,
        },
      },
    }),
  ]);

  return NextResponse.json({
    success: true,
    mustChangePassword: false,
    message: "Password updated successfully.",
  });
}
