import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isPublicSignupEnabled } from "@/lib/security/feature-gates";
import {
  normalizeAuthEmail,
  provisionOwnerAccount,
} from "@/lib/auth/provision-owner";

export type OAuthProfile = {
  provider: string;
  providerUserId: string;
  email: string;
  emailVerified?: boolean;
  name: string;
  gymName?: string;
  slug?: string;
};

export type OAuthSignInOutcome =
  | { status: "SIGNED_IN"; user: User }
  | {
      status: "NEEDS_ONBOARDING";
      profile: {
        provider: string;
        providerUserId: string;
        email: string;
        name: string;
      };
    }
  | {
      status: "REJECTED";
      reason:
        | "UNVERIFIED_EMAIL"
        | "ACCOUNT_DEACTIVATED"
        | "SIGNUP_DISABLED"
        | "PROVIDER_DISABLED"
        | "SUPER_ADMIN_LINK_BLOCKED"
        | "PROVIDER_IDENTITY_CONFLICT";
      message: string;
    };

export async function resolveOAuthSignInOutcome(
  profile: OAuthProfile,
): Promise<OAuthSignInOutcome> {
  if (profile.emailVerified !== true) {
    return {
      status: "REJECTED",
      reason: "UNVERIFIED_EMAIL",
      message: "OAuth provider email must be verified",
    };
  }

  const email = normalizeAuthEmail(profile.email);
  const provider = profile.provider.trim().toLowerCase();
  const providerUserId = profile.providerUserId.trim();

  if (provider !== "google") {
    return {
      status: "REJECTED",
      reason: "PROVIDER_DISABLED",
      message: "GitHub signup and sign-in are disabled. Continue with Google instead.",
    };
  }

  const linked = await prisma.userAuthProvider.findUnique({
    where: {
      provider_providerUserId: { provider, providerUserId },
    },
    include: { User: true },
  });

  if (linked) {
    if (!linked.User.isActive) {
      return {
        status: "REJECTED",
        reason: "ACCOUNT_DEACTIVATED",
        message: "Account deactivated",
      };
    }
    return { status: "SIGNED_IN", user: linked.User };
  }

  const existingByEmail = await prisma.user.findUnique({
    where: { email },
  });

  if (existingByEmail) {
    if (!existingByEmail.isActive) {
      return {
        status: "REJECTED",
        reason: "ACCOUNT_DEACTIVATED",
        message: "Account deactivated",
      };
    }

    if (existingByEmail.isSuperAdmin) {
      return {
        status: "REJECTED",
        reason: "SUPER_ADMIN_LINK_BLOCKED",
        message: "Super Admin accounts cannot auto-link by email without prior explicit provider binding",
      };
    }

    if (typeof prisma.userAuthProvider.findFirst === "function") {
      const existingProvider = await prisma.userAuthProvider.findFirst({
        where: {
          userId: existingByEmail.id,
          provider,
        },
        select: { providerUserId: true },
      });
      if (existingProvider && existingProvider.providerUserId !== providerUserId) {
        return {
          status: "REJECTED",
          reason: "PROVIDER_IDENTITY_CONFLICT",
          message: "A different external identity is already linked for this provider",
        };
      }
    }

    await prisma.userAuthProvider.upsert({
      where: {
        provider_providerUserId: { provider, providerUserId },
      },
      create: {
        userId: existingByEmail.id,
        provider,
        providerUserId,
      },
      update: {},
    });

    return { status: "SIGNED_IN", user: existingByEmail };
  }

  if (!isPublicSignupEnabled()) {
    return {
      status: "REJECTED",
      reason: "SIGNUP_DISABLED",
      message: "Public signup is disabled until security verification is complete",
    };
  }

  return {
    status: "NEEDS_ONBOARDING",
    profile: {
      provider,
      providerUserId,
      email,
      name: profile.name.replace(/\s+/g, " ").trim() || email.split("@")[0] || "Owner",
    },
  };
}

export async function resolveOAuthUser(profile: OAuthProfile): Promise<User> {
  const outcome = await resolveOAuthSignInOutcome({
    ...profile,
    emailVerified: profile.emailVerified ?? true,
  });

  if (outcome.status === "SIGNED_IN") {
    return outcome.user;
  }

  if (outcome.status === "REJECTED") {
    throw new Error(outcome.message);
  }

  const gymName = profile.gymName?.trim();
  if (!gymName) {
    throw new Error("OAuth signup requires gym workspace onboarding details");
  }

  const user = await provisionOwnerAccount({
    email: outcome.profile.email,
    name: outcome.profile.name,
    gymName,
    slug: profile.slug,
    oauthProvider: {
      provider: outcome.profile.provider,
      providerUserId: outcome.profile.providerUserId,
    },
  });

  return user;
}
