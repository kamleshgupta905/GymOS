import { hash } from "bcryptjs";
import { randomBytes } from "node:crypto";
import type { Account, Gym, SaasSubscription, User } from "@prisma/client";
import { Prisma, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  appendSlugSuffix,
  buildAutoGymSlugBase,
  validateExplicitGymSlug,
} from "@/lib/tenancy/slug-validation";
import { TRIAL_PRO_48H_SLUG } from "../../../prisma/seed-gymos";
import { emitSaasLifecycleNotification } from "@/lib/saas/notifications";
import { PRIVACY_VERSION, TERMS_VERSION } from "@/lib/legal/content";
import { ensureGymStarterPlans } from "@/lib/services/plan-resolution";

export function normalizeAuthEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalizeGymName(gymName: string): string {
  return gymName.replace(/\s+/g, " ").trim();
}

/** Synthetic contact number for email-only accounts (keeps legacy unique contactNumber). */
export function contactNumberForEmail(email: string): string {
  return `e:${normalizeAuthEmail(email)}`;
}

export type OwnerProvisioningErrorCode =
  | "INVALID_GYM_NAME"
  | "INVALID_SLUG"
  | "RESERVED_SLUG"
  | "SLUG_TAKEN"
  | "EMAIL_TAKEN"
  | "OAUTH_ALREADY_LINKED"
  | "TRIAL_PLAN_MISSING"
  | "SERVER_CLOCK_UNAVAILABLE"
  | "TERMS_NOT_ACCEPTED";

export class OwnerProvisioningError extends Error {
  readonly code: OwnerProvisioningErrorCode;

  constructor(code: OwnerProvisioningErrorCode, message: string) {
    super(message);
    this.name = "OwnerProvisioningError";
    this.code = code;
  }
}

export type ProvisionOwnerInput = {
  email: string;
  name: string;
  password?: string;
  gymName: string;
  slug?: string | null;
  acceptedTerms?: boolean;
  oauthProvider?: {
    provider: string;
    providerUserId: string;
  };
};

export type ProvisionOwnerResult = {
  user: User;
  account: Account;
  gym: Gym;
  subscription: SaasSubscription;
};

type ServerTrialClockRow = {
  trialStartedAt: Date | string;
  trialExpiresAt: Date | string;
};

function detectUniqueViolationTarget(
  error: unknown,
): "slug" | "email" | "oauth" | "other" | null {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== "P2002"
  ) {
    return null;
  }

  const rawTarget = error.meta?.target;
  const targets = Array.isArray(rawTarget)
    ? rawTarget.map((v) => String(v))
    : typeof rawTarget === "string"
      ? [rawTarget]
      : [];

  if (targets.some((t) => t.includes("slug") || t.includes("publicBookSlug"))) {
    return "slug";
  }
  if (targets.some((t) => t.includes("provider") || t.includes("providerUserId"))) {
    return "oauth";
  }
  if (targets.some((t) => t.includes("email") || t.includes("contactNumber"))) {
    return "email";
  }
  return "other";
}

export async function provisionOwnerAccountWithWorkspace(
  input: ProvisionOwnerInput,
): Promise<ProvisionOwnerResult> {
  if (input.acceptedTerms === false) {
    throw new OwnerProvisioningError(
      "TERMS_NOT_ACCEPTED",
      "Terms of Service and Privacy Policy acceptance is required",
    );
  }
  const email = normalizeAuthEmail(input.email);
  const normalizedName = input.name.replace(/\s+/g, " ").trim();
  const gymName = normalizeGymName(input.gymName);

  if (gymName.length < 2 || gymName.length > 80) {
    throw new OwnerProvisioningError(
      "INVALID_GYM_NAME",
      "Gym name must be between 2 and 80 characters",
    );
  }

  const rawSlug = typeof input.slug === "string" ? input.slug.trim() : "";
  let explicitSlug: string | null = null;
  if (rawSlug.length > 0) {
    const slugCheck = validateExplicitGymSlug(rawSlug);
    if (!slugCheck.ok) {
      throw new OwnerProvisioningError(slugCheck.code, slugCheck.message);
    }
    explicitSlug = slugCheck.slug;
  }

  const contactNumber = contactNumberForEmail(email);
  const passwordHash = input.password
    ? await hash(input.password, 12)
    : await hash(randomBytes(32).toString("hex"), 12);

  const autoSlugBase = explicitSlug ? null : buildAutoGymSlugBase(gymName);
  const maxAttempts = explicitSlug ? 1 : 5;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const provisioned = await prisma.$transaction(async (tx) => {
        const trialPlan = await tx.saasPlan.findUnique({
          where: { slug: TRIAL_PRO_48H_SLUG },
          select: { id: true, slug: true },
        });

        if (!trialPlan) {
          throw new OwnerProvisioningError(
            "TRIAL_PLAN_MISSING",
            "Internal 48-hour trial plan (trial-pro-48h) is not seeded",
          );
        }

        const clockRows = await tx.$queryRaw<ServerTrialClockRow[]>(
          Prisma.sql`
            SELECT
              date_trunc('milliseconds', NOW())::timestamptz AS "trialStartedAt",
              (date_trunc('milliseconds', NOW()) + INTERVAL '48 hours')::timestamptz AS "trialExpiresAt"
          `,
        );
        const clock = clockRows?.[0];
        if (!clock?.trialStartedAt || !clock?.trialExpiresAt) {
          throw new OwnerProvisioningError(
            "SERVER_CLOCK_UNAVAILABLE",
            "Failed to read PostgreSQL server timestamps for 48-hour trial",
          );
        }

        const trialStartedAt = new Date(clock.trialStartedAt);
        const trialExpiresAt = new Date(clock.trialExpiresAt);

        let resolvedSlug: string;
        if (explicitSlug) {
          const existingExplicit = await tx.gym.findFirst({
            where: {
              OR: [{ slug: explicitSlug }, { publicBookSlug: explicitSlug }],
            },
            select: { id: true },
          });
          if (existingExplicit) {
            throw new OwnerProvisioningError(
              "SLUG_TAKEN",
              "This workspace URL slug is already taken",
            );
          }
          resolvedSlug = explicitSlug;
        } else {
          const base = autoSlugBase!;
          let candidate = attempt === 0 ? base : appendSlugSuffix(base);

          for (let probe = 0; probe < 5; probe++) {
            const existingAuto = await tx.gym.findFirst({
              where: {
                OR: [{ slug: candidate }, { publicBookSlug: candidate }],
              },
              select: { id: true },
            });
            if (!existingAuto) break;
            candidate = appendSlugSuffix(base);
          }

          resolvedSlug = candidate;
        }

        const account = await tx.account.create({
          data: {
            name: gymName,
            plan: "FREE",
            status: "TRIAL",
            trialStartedAt,
            trialExpiresAt,
          },
        });

        const gym = await tx.gym.create({
          data: {
            accountId: account.id,
            name: gymName,
            slug: resolvedSlug,
            publicBookSlug: resolvedSlug,
          },
        });

        await ensureGymStarterPlans(tx, gym.id);

        const subscription = await tx.saasSubscription.create({
          data: {
            accountId: account.id,
            planId: trialPlan.id,
            status: "TRIAL",
            currentPeriodStart: trialStartedAt,
            currentPeriodEnd: trialExpiresAt,
          },
        });

        const user = await tx.user.create({
          data: {
            email,
            contactNumber,
            passwordHash,
            name: normalizedName,
            role: Role.ADMIN,
            isSuperAdmin: false,
            mustChangePassword: false,
            isActive: true,
            accountId: account.id,
            ...(input.acceptedTerms
              ? {
                  termsAcceptedAt: trialStartedAt,
                  termsVersion: TERMS_VERSION,
                  privacyVersion: PRIVACY_VERSION,
                }
              : {}),
            AccountMembership: {
              create: {
                accountId: account.id,
                gymId: null,
                role: "OWNER",
                isActive: true,
              },
            },
          },
        });

        if (input.oauthProvider) {
          await tx.userAuthProvider.create({
            data: {
              userId: user.id,
              provider: input.oauthProvider.provider.trim().toLowerCase(),
              providerUserId: input.oauthProvider.providerUserId,
            },
          });
        }

        if (input.acceptedTerms && typeof tx.auditLog?.create === "function") {
          await tx.auditLog.create({
            data: {
              userId: user.id,
              gymId: gym.id,
              action: "legal_terms_accepted",
              entityType: "User",
              entityId: user.id,
              details: {
                accountId: account.id,
                termsVersion: TERMS_VERSION,
                privacyVersion: PRIVACY_VERSION,
                acceptedAt: trialStartedAt.toISOString(),
                channel: input.oauthProvider ? "oauth_onboarding" : "email_signup",
              },
            },
          });
        }

        return { user, account, gym, subscription };
      });

      if (typeof prisma.staffNotification?.create === "function") {
        await Promise.allSettled([
          emitSaasLifecycleNotification({
            prismaClient: prisma,
            accountId: provisioned.account.id,
            gymId: provisioned.gym.id,
            type: "WELCOME",
            dedupeKey: `welcome:${provisioned.account.id}`,
            title: "Welcome to GymOS",
            body: `Your isolated workspace (${provisioned.gym.name}) is ready. Complete your setup checklist to get started.`,
            actionUrl: "/dashboard",
          }),
          emitSaasLifecycleNotification({
            prismaClient: prisma,
            accountId: provisioned.account.id,
            gymId: provisioned.gym.id,
            type: "TRIAL_STARTED",
            dedupeKey: `trial_started:${provisioned.account.id}`,
            title: "48-Hour Pro Trial Started",
            body: `Your 48-hour evaluation expires on ${provisioned.account.trialExpiresAt?.toISOString() ?? "in 48 hours"}. Up to 5 gym locations and unlimited members are unlocked.`,
            actionUrl: "/dashboard/billing",
          }),
        ]);
      }

      return provisioned;
    } catch (error) {
      if (error instanceof OwnerProvisioningError) {
        throw error;
      }

      const uniqueTarget = detectUniqueViolationTarget(error);
      if (uniqueTarget === "email") {
        throw new OwnerProvisioningError(
          "EMAIL_TAKEN",
          "An account with this email already exists",
        );
      }
      if (uniqueTarget === "oauth") {
        throw new OwnerProvisioningError(
          "OAUTH_ALREADY_LINKED",
          "This sign-in provider is already linked to another workspace",
        );
      }
      if (uniqueTarget === "slug") {
        if (explicitSlug) {
          throw new OwnerProvisioningError(
            "SLUG_TAKEN",
            "This workspace URL slug is already taken",
          );
        }
        if (attempt + 1 < maxAttempts) {
          continue;
        }
        throw new OwnerProvisioningError(
          "SLUG_TAKEN",
          "Could not allocate a unique workspace URL slug. Please try again.",
        );
      }

      throw error;
    }
  }

  throw new OwnerProvisioningError(
    "SLUG_TAKEN",
    "Could not allocate a unique workspace URL slug. Please try again.",
  );
}

export async function provisionOwnerAccount(
  input: ProvisionOwnerInput,
): Promise<User> {
  const result = await provisionOwnerAccountWithWorkspace(input);
  return result.user;
}

export async function findUserByLoginIdentifier(identifier: string) {
  const trimmed = identifier.trim();
  const normalizedEmail = trimmed.includes("@") ? normalizeAuthEmail(trimmed) : null;

  return prisma.user.findFirst({
    where: {
      OR: [
        { contactNumber: trimmed },
        ...(normalizedEmail
          ? [{ email: normalizedEmail }, { contactNumber: contactNumberForEmail(normalizedEmail) }]
          : []),
      ],
    },
  });
}
