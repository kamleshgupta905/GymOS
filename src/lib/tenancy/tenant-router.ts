import type { AccountMemberRole, TenantStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getAccountMemberRole } from "@/lib/account-scope";
import { userCanAccessGym } from "@/lib/gym-scope";
import { resolveGymLogoSignedUrlForProfile } from "@/lib/storage/tenant-storage-service";
import { validateExplicitGymSlug } from "@/lib/tenancy/slug-validation";

export type AuthorizedTenantGymRouteContext = {
  gym: {
    id: string;
    name: string;
    slug: string;
    publicBookSlug: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    brandColor: string | null;
    tagline: string | null;
    logoUrl: string | null;
    logoSignedUrl: string | null;
    hasPrivateLogo: boolean;
    currencyCode: string;
    isDemo: boolean;
  };
  account: {
    name: string;
    status: TenantStatus;
    isDemo: boolean;
    trialExpiresAt: Date | null;
  };
  role: AccountMemberRole | null;
  isSuperAdminView: boolean;
  canOpenSettings: boolean;
};

/**
 * Resolves the canonical `/g/[slug]` workspace strictly on the server.
 * Returns `null` for malformed, reserved, non-existent, or unauthorized slugs
 * so the caller can return 404 without leaking cross-tenant slug existence.
 */
export async function resolveAuthorizedGymBySlug(input: {
  userId: string;
  isSuperAdmin?: boolean;
  rawSlug: string;
}): Promise<AuthorizedTenantGymRouteContext | null> {
  const slugCheck = validateExplicitGymSlug(input.rawSlug);
  if (!slugCheck.ok) {
    return null;
  }

  const actor = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { isActive: true, isSuperAdmin: true },
  });
  if (!actor?.isActive) {
    return null;
  }

  const gym = await prisma.gym.findUnique({
    where: { slug: slugCheck.slug },
    select: {
      id: true,
      accountId: true,
      name: true,
      slug: true,
      publicBookSlug: true,
      address: true,
      phone: true,
      email: true,
      brandColor: true,
      tagline: true,
      logoUrl: true,
      logoStorageKey: true,
      currencyCode: true,
      isDemo: true,
      Account: {
        select: {
          name: true,
          status: true,
          isDemo: true,
          trialExpiresAt: true,
        },
      },
    },
  });

  if (!gym || !gym.slug) {
    return null;
  }

  const hasMembershipAccess = await userCanAccessGym(input.userId, gym.id);
  const superAdminAllowed =
    input.isSuperAdmin === true && actor.isSuperAdmin === true;

  if (!hasMembershipAccess && !superAdminAllowed) {
    return null;
  }

  const role = await getAccountMemberRole(input.userId, gym.accountId, gym.id);

  const logoSignedUrl = await resolveGymLogoSignedUrlForProfile({
    gymId: gym.id,
    accountId: gym.accountId,
    logoStorageKey: gym.logoStorageKey,
  });

  const canOpenSettings =
    role === "OWNER" || role === "ADMIN" || role === "MANAGER";

  return {
    gym: {
      id: gym.id,
      name: gym.name,
      slug: gym.slug,
      publicBookSlug: gym.publicBookSlug,
      address: gym.address,
      phone: gym.phone,
      email: gym.email,
      brandColor: gym.brandColor,
      tagline: gym.tagline,
      logoUrl: gym.logoUrl,
      logoSignedUrl,
      hasPrivateLogo: Boolean(gym.logoStorageKey),
      currencyCode: gym.currencyCode,
      isDemo: gym.isDemo,
    },
    account: {
      name: gym.Account.name,
      status: gym.Account.status,
      isDemo: gym.Account.isDemo,
      trialExpiresAt: gym.Account.trialExpiresAt,
    },
    role,
    isSuperAdminView: !hasMembershipAccess && superAdminAllowed,
    canOpenSettings,
  };
}

export function buildCanonicalGymPath(slug: string): string {
  return `/g/${encodeURIComponent(slug.trim().toLowerCase())}`;
}
