import { NextRequest, NextResponse } from "next/server";
import type { AccountMemberRole, Prisma } from "@prisma/client";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ApiErrors } from "@/lib/api-handler";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { readRequestedGymIdFromRequest } from "@/lib/gym-scope";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { resolveGymLogoSignedUrlForProfile } from "@/lib/storage/tenant-storage-service";
import {
  applyOwnerGymSlugUpdateInTx,
  GymSlugError,
  isSlugUniqueViolation,
} from "@/lib/tenancy/slug-service";
import { validateExplicitGymSlug } from "@/lib/tenancy/slug-validation";
import { gymKeyWhere } from "@/domains/platform/settings/service";
import {
  billCodePrefixKey,
  chargeAdmissionFeeKey,
  chargeDiscountPresetsKey,
  chargeTaxPercentKey,
  memberCodePrefixKey,
} from "@/lib/gym-settings/keys";

const ALLOWED_PROFILE_READ_ROLES: ReadonlySet<AccountMemberRole> = new Set([
  "OWNER",
  "ADMIN",
  "MANAGER",
]);

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const FORBIDDEN_PROFILE_FIELDS = [
  "id",
  "accountId",
  "gymId",
  "isDemo",
  "logoStorageKey",
  "publicBookSlug",
  "role",
  "isSuperAdmin",
  "status",
  "trialExpiresAt",
  "createdAt",
  "updatedAt",
] as const;

export const gymProfileUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    slug: z.string().trim().min(1).max(80).optional(),
    address: z.string().trim().max(500).optional().nullable(),
    phone: z.string().trim().max(40).optional().nullable(),
    email: z.string().trim().email().max(254).optional().nullable(),
    logoUrl: z.string().trim().url().max(2048).optional().nullable(),
    brandColor: z
      .string()
      .trim()
      .regex(HEX_COLOR_RE, "Brand color must be a 6-digit hex color like #f97316")
      .optional()
      .nullable(),
    tagline: z.string().trim().max(160).optional().nullable(),
    financialYearStart: z.string().optional().nullable(),
    financialYearEnd: z.string().optional().nullable(),
    currencyCode: z.string().trim().min(3).max(3).optional(),
    memberCodePrefix: z.string().trim().max(24).optional(),
    billCodePrefix: z.string().trim().max(24).optional(),
    chargeAdmissionFee: z.number().min(0).optional(),
    chargeTaxPercent: z.number().min(0).max(100).optional(),
    chargeDiscountPresets: z.array(z.number().min(0)).optional(),
  })
  .strict()
  .superRefine((obj, ctx) => {
    for (const key of FORBIDDEN_PROFILE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Field "${key}" is not allowed`,
        });
      }
    }
    if (obj.slug !== undefined) {
      const slugCheck = validateExplicitGymSlug(obj.slug);
      if (!slugCheck.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: slugCheck.message,
        });
      }
    }
  });

const MANAGER_ALLOWED_FIELDS = new Set(["address", "phone", "email"]);

export type GymProfilePermissions = {
  role: AccountMemberRole | null;
  isSuperAdminView: boolean;
  canEditOperationalInfo: boolean;
  canEditProfile: boolean;
  canEditBranding: boolean;
  canManageLogo: boolean;
  canEditSlug: boolean;
  canEditFinancialSettings: boolean;
};

export function buildGymProfilePermissions(
  role: AccountMemberRole | null,
  isSuperAdminView = false,
): GymProfilePermissions {
  if (isSuperAdminView) {
    return {
      role: null,
      isSuperAdminView: true,
      canEditOperationalInfo: false,
      canEditProfile: false,
      canEditBranding: false,
      canManageLogo: false,
      canEditSlug: false,
      canEditFinancialSettings: false,
    };
  }

  const isOwner = role === "OWNER";
  const isAdmin = role === "ADMIN";
  const isManager = role === "MANAGER";

  return {
    role,
    isSuperAdminView: false,
    canEditOperationalInfo: isOwner || isAdmin || isManager,
    canEditProfile: isOwner || isAdmin,
    canEditBranding: isOwner || isAdmin,
    canManageLogo: isOwner || isAdmin,
    canEditSlug: isOwner,
    canEditFinancialSettings: isOwner || isAdmin,
  };
}

type SafeProfileGym = {
  id: string;
  name: string;
  slug: string | null;
  publicBookSlug: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  logoUrl: string | null;
  logoStorageKey: string | null;
  brandColor: string | null;
  tagline: string | null;
  isDemo: boolean;
  financialYearStart: Date | null;
  financialYearEnd: Date | null;
  currencyCode: string;
};

type ChargeSettingsProjection = {
  memberCodePrefix: string;
  billCodePrefix: string;
  chargeAdmissionFee: number;
  chargeTaxPercent: number;
  chargeDiscountPresets: number[];
};

const SAFE_GYM_SELECT = {
  id: true,
  accountId: true,
  name: true,
  slug: true,
  publicBookSlug: true,
  address: true,
  phone: true,
  email: true,
  logoUrl: true,
  logoStorageKey: true,
  brandColor: true,
  tagline: true,
  isDemo: true,
  financialYearStart: true,
  financialYearEnd: true,
  currencyCode: true,
} as const;

async function readChargeSettings(
  gymId: string,
  db: Pick<Prisma.TransactionClient, "setting"> = prisma,
): Promise<ChargeSettingsProjection> {
  const keys = [
    memberCodePrefixKey(gymId),
    billCodePrefixKey(gymId),
    chargeAdmissionFeeKey(gymId),
    chargeTaxPercentKey(gymId),
    chargeDiscountPresetsKey(gymId),
  ];
  const settings = await db.setting.findMany({
    where: { gymId, key: { in: keys } },
  });
  const map = Object.fromEntries(settings.map((s) => [s.key, s.value]));

  return {
    memberCodePrefix: map[memberCodePrefixKey(gymId)] ?? "MEM-",
    billCodePrefix: map[billCodePrefixKey(gymId)] ?? "GK-",
    chargeAdmissionFee: parseFloat(map[chargeAdmissionFeeKey(gymId)] ?? "0"),
    chargeTaxPercent: parseFloat(map[chargeTaxPercentKey(gymId)] ?? "0"),
    chargeDiscountPresets: (() => {
      const raw = map[chargeDiscountPresetsKey(gymId)];
      if (!raw) return [];
      try {
        return JSON.parse(raw) as number[];
      } catch {
        return [];
      }
    })(),
  };
}

function toSafeGymProfilePayload(input: {
  gym: SafeProfileGym;
  logoSignedUrl: string | null;
  role: AccountMemberRole | null;
  isSuperAdminView?: boolean;
  chargeSettings?: ChargeSettingsProjection;
}) {
  const { gym, logoSignedUrl, role, isSuperAdminView = false, chargeSettings } =
    input;
  const permissions = buildGymProfilePermissions(role, isSuperAdminView);

  return {
    id: gym.id,
    name: gym.name,
    slug: gym.slug,
    publicBookSlug: gym.publicBookSlug,
    address: gym.address,
    phone: gym.phone,
    email: gym.email,
    logoUrl: gym.logoUrl,
    logoSignedUrl,
    hasPrivateLogo: Boolean(gym.logoStorageKey),
    brandColor: gym.brandColor,
    tagline: gym.tagline,
    isDemo: gym.isDemo,
    currencyCode: gym.currencyCode,
    ...(permissions.canEditFinancialSettings
      ? {
          financialYearStart: gym.financialYearStart,
          financialYearEnd: gym.financialYearEnd,
          memberCodePrefix: chargeSettings?.memberCodePrefix ?? "MEM-",
          billCodePrefix: chargeSettings?.billCodePrefix ?? "GK-",
          chargeAdmissionFee: chargeSettings?.chargeAdmissionFee ?? 0,
          chargeTaxPercent: chargeSettings?.chargeTaxPercent ?? 0,
          chargeDiscountPresets: chargeSettings?.chargeDiscountPresets ?? [],
        }
      : {
          financialYearStart: null,
          financialYearEnd: null,
        }),
    permissions,
  };
}

async function resolveSuperAdminOversightGymId(
  request: NextRequest,
  userId: string,
): Promise<string | null> {
  const actor = await prisma.user.findUnique({
    where: { id: userId },
    select: { isActive: true, isSuperAdmin: true },
  });
  if (!actor?.isActive || !actor.isSuperAdmin) {
    return null;
  }

  const requestedGymId = readRequestedGymIdFromRequest(request);
  if (!requestedGymId) {
    return null;
  }

  const target = await prisma.gym.findUnique({
    where: { id: requestedGymId },
    select: { id: true },
  });
  return target?.id ?? null;
}

export async function getGymProfileHandler(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;

  const ctx = await requireAuthorizedGymContext(request);
  let targetGymId: string;
  let effectiveRole: AccountMemberRole | null = null;
  let isSuperAdminView = false;

  if (ctx instanceof NextResponse) {
    const session = await auth();
    if (!session?.user?.id || session.user.mustChangePassword || !session.user.isSuperAdmin) {
      return ctx;
    }

    const oversightGymId = await resolveSuperAdminOversightGymId(
      request,
      session.user.id,
    );
    if (!oversightGymId) {
      return ctx;
    }
    targetGymId = oversightGymId;
    isSuperAdminView = true;
  } else {
    effectiveRole = ctx.accountMemberRole;
    if (!effectiveRole || !ALLOWED_PROFILE_READ_ROLES.has(effectiveRole)) {
      if (ctx.session.user.isSuperAdmin) {
        const actor = await prisma.user.findUnique({
          where: { id: ctx.session.user.id },
          select: { isActive: true, isSuperAdmin: true },
        });
        if (actor?.isActive && actor.isSuperAdmin) {
          targetGymId = ctx.gymId;
          isSuperAdminView = true;
          effectiveRole = null;
        } else {
          return ApiErrors.forbidden(
            "Insufficient permissions to view gym workspace settings",
          );
        }
      } else {
        return ApiErrors.forbidden(
          "Insufficient permissions to view gym workspace settings",
        );
      }
    } else {
      targetGymId = ctx.gymId;
    }
  }

  const gym = await prisma.gym.findUnique({
    where: { id: targetGymId },
    select: SAFE_GYM_SELECT,
  });
  if (!gym) return ApiErrors.notFound("Gym");

  const permissions = buildGymProfilePermissions(effectiveRole, isSuperAdminView);
  const chargeSettings = permissions.canEditFinancialSettings
    ? await readChargeSettings(targetGymId)
    : undefined;

  const logoSignedUrl = await resolveGymLogoSignedUrlForProfile({
    gymId: gym.id,
    accountId: gym.accountId,
    logoStorageKey: gym.logoStorageKey,
  });

  return NextResponse.json(
    toSafeGymProfilePayload({
      gym,
      logoSignedUrl,
      role: effectiveRole,
      isSuperAdminView,
      chargeSettings,
    }),
  );
}

export async function putGymProfileHandler(request: NextRequest) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;

  const ctx = await requireAuthorizedGymContext(request);
  if (ctx instanceof NextResponse) return ctx;

  // Oversight-only Super Admins without explicit workspace role remain strictly read-only
  const effectiveRole = ctx.accountMemberRole;
  if (!effectiveRole || !ALLOWED_PROFILE_READ_ROLES.has(effectiveRole)) {
    return ApiErrors.forbidden(
      "Insufficient permissions to update gym profile",
    );
  }

  const parsed = await parseJsonBody(request, gymProfileUpdateSchema);
  if (!parsed.ok) return parsed.response;

  const d = parsed.data;

  // Enforce strict per-role boundary on sensitive fields
  if (effectiveRole === "MANAGER") {
    const disallowed = Object.keys(d).filter(
      (key) =>
        (d as Record<string, unknown>)[key] !== undefined &&
        !MANAGER_ALLOWED_FIELDS.has(key),
    );
    if (disallowed.length > 0) {
      return ApiErrors.forbidden(
        "Managers can only update operational contact details (address, phone, email)",
      );
    }
  }

  if (d.slug !== undefined && effectiveRole !== "OWNER") {
    return ApiErrors.forbidden(
      "Only the workspace account owner can change the gym URL slug",
    );
  }

  const permissions = buildGymProfilePermissions(effectiveRole, false);

  try {
    const { gym, chargeSettings } = await prisma.$transaction(async (tx) => {
      if (d.slug !== undefined) {
        await applyOwnerGymSlugUpdateInTx(tx, {
          actorUserId: ctx.session.user.id,
          gymId: ctx.gymId,
          requestedSlug: d.slug,
        });
      }

      const updatedGym = await tx.gym.update({
        where: { id: ctx.gymId },
        data: {
          ...(d.name !== undefined && { name: d.name }),
          ...(d.address !== undefined && { address: d.address }),
          ...(d.phone !== undefined && { phone: d.phone }),
          ...(d.email !== undefined && { email: d.email }),
          ...(d.logoUrl !== undefined && { logoUrl: d.logoUrl }),
          ...(d.brandColor !== undefined && { brandColor: d.brandColor }),
          ...(d.tagline !== undefined && { tagline: d.tagline }),
          ...(d.currencyCode !== undefined && {
            currencyCode: d.currencyCode.toUpperCase(),
          }),
          ...(d.financialYearStart !== undefined && {
            financialYearStart: d.financialYearStart
              ? new Date(d.financialYearStart)
              : null,
          }),
          ...(d.financialYearEnd !== undefined && {
            financialYearEnd: d.financialYearEnd
              ? new Date(d.financialYearEnd)
              : null,
          }),
        },
        select: SAFE_GYM_SELECT,
      });

      const settingUpserts: Array<{ key: string; value: string }> = [];
      if (d.memberCodePrefix !== undefined) {
        settingUpserts.push({
          key: memberCodePrefixKey(ctx.gymId),
          value: d.memberCodePrefix,
        });
      }
      if (d.billCodePrefix !== undefined) {
        settingUpserts.push({
          key: billCodePrefixKey(ctx.gymId),
          value: d.billCodePrefix,
        });
      }
      if (d.chargeAdmissionFee !== undefined) {
        settingUpserts.push({
          key: chargeAdmissionFeeKey(ctx.gymId),
          value: String(d.chargeAdmissionFee),
        });
      }
      if (d.chargeTaxPercent !== undefined) {
        settingUpserts.push({
          key: chargeTaxPercentKey(ctx.gymId),
          value: String(d.chargeTaxPercent),
        });
      }
      if (d.chargeDiscountPresets !== undefined) {
        settingUpserts.push({
          key: chargeDiscountPresetsKey(ctx.gymId),
          value: JSON.stringify(d.chargeDiscountPresets),
        });
      }

      for (const { key, value } of settingUpserts) {
        await tx.setting.upsert({
          where: gymKeyWhere(ctx.gymId, key),
          create: { gymId: ctx.gymId, key, value },
          update: { value },
        });
      }

      const nextChargeSettings = permissions.canEditFinancialSettings
        ? await readChargeSettings(ctx.gymId, tx)
        : undefined;

      return { gym: updatedGym, chargeSettings: nextChargeSettings };
    });

    const logoSignedUrl = await resolveGymLogoSignedUrlForProfile({
      gymId: gym.id,
      accountId: gym.accountId,
      logoStorageKey: gym.logoStorageKey,
    });

    return NextResponse.json(
      toSafeGymProfilePayload({
        gym,
        logoSignedUrl,
        role: effectiveRole,
        chargeSettings,
      }),
    );
  } catch (error) {
    if (error instanceof GymSlugError) {
      if (error.code === "SLUG_TAKEN") {
        return ApiErrors.conflict(error.message);
      }
      if (error.code === "FORBIDDEN") {
        return ApiErrors.forbidden(error.message);
      }
      if (error.code === "GYM_NOT_FOUND") {
        return ApiErrors.notFound("Gym");
      }
      return ApiErrors.validationError(error.message);
    }
    if (isSlugUniqueViolation(error)) {
      return ApiErrors.conflict("This workspace URL slug is already taken");
    }
    throw error;
  }
}
