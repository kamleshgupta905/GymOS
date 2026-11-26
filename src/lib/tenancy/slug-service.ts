import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  validateExplicitGymSlug,
  type GymSlugValidationFailure,
} from "@/lib/tenancy/slug-validation";

export type GymSlugServiceErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "GYM_NOT_FOUND"
  | "INVALID_SLUG"
  | "RESERVED_SLUG"
  | "SLUG_TAKEN";

export class GymSlugError extends Error {
  readonly code: GymSlugServiceErrorCode;
  readonly statusCode: number;

  constructor(code: GymSlugServiceErrorCode, statusCode: number, message: string) {
    super(message);
    this.name = "GymSlugError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export type GymSlugAvailabilityResult =
  | {
      ok: true;
      available: true;
      slug: string;
    }
  | {
      ok: true;
      available: false;
      slug: string;
      code: "SLUG_TAKEN";
      message: string;
    }
  | (GymSlugValidationFailure & {
      available: false;
    });

type SlugTxClient = Pick<
  Prisma.TransactionClient,
  "user" | "accountMembership" | "gym"
> | Pick<PrismaClient, "user" | "accountMembership" | "gym">;

export function isSlugUniqueViolation(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== "P2002"
  ) {
    return false;
  }
  const rawTarget = error.meta?.target;
  const targets = Array.isArray(rawTarget)
    ? rawTarget.map((v) => String(v))
    : typeof rawTarget === "string"
      ? [rawTarget]
      : [];
  return targets.some((t) => t.includes("slug") || t.includes("publicBookSlug"));
}

/**
 * Only an active Account OWNER (AccountMembership.role === "OWNER") may change
 * a workspace URL slug. Legacy User.role === "ADMIN" alone does not grant OWNER rights.
 */
export async function userIsVerifiedAccountOwner(
  userId: string,
  accountId: string,
  gymId: string,
  db: SlugTxClient = prisma,
): Promise<boolean> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { isActive: true },
  });
  if (!user?.isActive) return false;

  const membership = await db.accountMembership.findUnique({
    where: { userId_accountId: { userId, accountId } },
    select: { role: true, gymId: true, isActive: true },
  });
  if (!membership || !membership.isActive || membership.role !== "OWNER") {
    return false;
  }
  return membership.gymId === null || membership.gymId === gymId;
}

export async function checkGymSlugAvailability(
  rawSlug: string,
  excludeGymId?: string,
): Promise<GymSlugAvailabilityResult> {
  const validation = validateExplicitGymSlug(rawSlug);
  if (!validation.ok) {
    return {
      ...validation,
      available: false,
    };
  }

  const existing = await prisma.gym.findFirst({
    where: {
      ...(excludeGymId ? { id: { not: excludeGymId } } : {}),
      OR: [{ slug: validation.slug }, { publicBookSlug: validation.slug }],
    },
    select: { id: true },
  });

  if (existing) {
    return {
      ok: true,
      available: false,
      slug: validation.slug,
      code: "SLUG_TAKEN",
      message: "This workspace URL slug is already taken",
    };
  }

  return {
    ok: true,
    available: true,
    slug: validation.slug,
  };
}

/**
 * Runs inside an active Prisma transaction so slug updates can compose
 * atomically with broader gym profile updates.
 */
export async function applyOwnerGymSlugUpdateInTx(
  tx: SlugTxClient,
  input: {
    actorUserId: string;
    gymId: string;
    requestedSlug: string;
  },
): Promise<{
  id: string;
  name: string;
  slug: string;
  publicBookSlug: string | null;
}> {
  const validation = validateExplicitGymSlug(input.requestedSlug);
  if (!validation.ok) {
    throw new GymSlugError(validation.code, 400, validation.message);
  }
  const normalizedSlug = validation.slug;

  const gym = await tx.gym.findUnique({
    where: { id: input.gymId },
    select: {
      id: true,
      accountId: true,
      name: true,
      slug: true,
      publicBookSlug: true,
    },
  });
  if (!gym) {
    throw new GymSlugError("GYM_NOT_FOUND", 404, "Gym not found");
  }

  const isOwner = await userIsVerifiedAccountOwner(
    input.actorUserId,
    gym.accountId,
    gym.id,
    tx,
  );
  if (!isOwner) {
    throw new GymSlugError(
      "FORBIDDEN",
      403,
      "Only the workspace account owner can change the gym URL slug",
    );
  }

  const shouldSyncPublicBookSlug =
    gym.publicBookSlug === null || gym.publicBookSlug === gym.slug;

  if (
    gym.slug === normalizedSlug &&
    (!shouldSyncPublicBookSlug || gym.publicBookSlug === normalizedSlug)
  ) {
    return {
      id: gym.id,
      name: gym.name,
      slug: gym.slug,
      publicBookSlug: gym.publicBookSlug,
    };
  }

  const collision = await tx.gym.findFirst({
    where: {
      id: { not: gym.id },
      OR: [{ slug: normalizedSlug }, { publicBookSlug: normalizedSlug }],
    },
    select: { id: true },
  });

  if (collision) {
    throw new GymSlugError(
      "SLUG_TAKEN",
      409,
      "This workspace URL slug is already taken",
    );
  }

  const updated = await tx.gym.update({
    where: { id: gym.id },
    data: {
      slug: normalizedSlug,
      ...(shouldSyncPublicBookSlug ? { publicBookSlug: normalizedSlug } : {}),
    },
    select: {
      id: true,
      name: true,
      slug: true,
      publicBookSlug: true,
    },
  });

  return {
    id: updated.id,
    name: updated.name,
    slug: updated.slug ?? normalizedSlug,
    publicBookSlug: updated.publicBookSlug,
  };
}

export async function updateGymSlugForOwner(input: {
  actorUserId: string;
  gymId: string;
  requestedSlug: string;
}): Promise<{
  id: string;
  name: string;
  slug: string;
  publicBookSlug: string | null;
}> {
  try {
    return await prisma.$transaction((tx) =>
      applyOwnerGymSlugUpdateInTx(tx, input),
    );
  } catch (error) {
    if (error instanceof GymSlugError) {
      throw error;
    }
    if (isSlugUniqueViolation(error)) {
      throw new GymSlugError(
        "SLUG_TAKEN",
        409,
        "This workspace URL slug is already taken",
      );
    }
    throw error;
  }
}
