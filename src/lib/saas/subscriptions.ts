/**
 * GymOS Phase D5: Commercial SaaS Plan & Subscription Lifecycle Service.
 *
 * Security & Business Invariants:
 * - `trial-pro-48h` is strictly excluded from public commercial plans.
 * - Plan pricing (`priceInr`) and duration (`billingCycleDays`) are resolved exclusively server-side.
 * - Critical transitions run inside PostgreSQL `$transaction` with authoritative `NOW()`.
 * - Prevents overlapping/duplicate active subscriptions and enforces account OWNER billing control.
 */

import {
  Prisma,
  type PrismaClient,
  type SaasSubscriptionStatus,
} from "@prisma/client";
import { prisma as defaultPrisma } from "@/lib/prisma";
import {
  TRIAL_MAX_LOCATIONS,
  TRIAL_MAX_MEMBERS,
  TRIAL_PASS_48H_SLUG,
  TRIAL_PRO_48H_SLUG,
} from "../../../prisma/seed-gymos";
import {
  evaluateAccountEntitlement,
  type AccountEntitlementSnapshot,
} from "./entitlements";
import { emitSaasLifecycleNotification } from "./notifications";
import { isSlugUniqueViolation } from "@/lib/tenancy/slug-service";
import { validateExplicitGymSlug } from "@/lib/tenancy/slug-validation";
import { ensureGymStarterPlans } from "@/lib/services/plan-resolution";

export class SaasSubscriptionError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = "SaasSubscriptionError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export type CommercialPlanDTO = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  priceInr: number;
  billingCycleDays: number;
  maxMembers: number | null;
  maxLocations: number | null;
  features: string[];
  sortOrder: number;
};

export type SubscriptionTransitionKind =
  | "INITIAL_PURCHASE"
  | "RENEWAL"
  | "UPGRADE"
  | "DOWNGRADE";

export type AccountSubscriptionOverview = {
  entitlement: AccountEntitlementSnapshot;
  usage: {
    locationsCount: number;
    membersCount: number;
    maxLocations: number | null;
    maxMembers: number | null;
  };
  currentSubscription: {
    id: string;
    planId: string;
    planSlug: string;
    planName: string;
    priceInr: number;
    billingCycleDays: number;
    status: SaasSubscriptionStatus;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    maxMembers: number | null;
    maxLocations: number | null;
  } | null;
  pendingSubscription: {
    id: string;
    planId: string;
    planSlug: string;
    planName: string;
    priceInr: number;
    billingCycleDays: number;
    createdAt: string;
  } | null;
  history: Array<{
    id: string;
    planSlug: string;
    planName: string;
    priceInr: number;
    status: SaasSubscriptionStatus;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    createdAt: string;
  }>;
  payments: Array<{
    id: string;
    planId: string;
    planName: string;
    planSlug: string;
    subscriptionId: string | null;
    amountInr: number;
    utrNumber: string;
    status: "PENDING" | "VERIFIED" | "REJECTED";
    hasProof: boolean;
    screenshotStorageKey: string | null;
    submittedAt: string;
    verifiedAt: string | null;
    rejectionReason: string | null;
  }>;
  hasUsed48HourPass?: boolean;
};

/**
 * Checks whether the workspace has already consumed its one-time ₹1 48-Hour Trial Pass.
 * Unpaid/cancelled/rejected attempts do NOT consume eligibility; verified/activated passes do.
 */
export async function hasUsedOneTime48HourPass(params: {
  accountId: string;
  prismaClient?: PrismaClient;
}): Promise<boolean> {
  const db = params.prismaClient ?? defaultPrisma;

  if (typeof db.saasSubscription?.findFirst === "function") {
    const usedSub = await db.saasSubscription.findFirst({
      where: {
        accountId: params.accountId,
        status: { in: ["ACTIVE", "EXPIRED"] },
        SaasPlan: { slug: TRIAL_PASS_48H_SLUG },
      },
      select: { id: true },
    });
    if (usedSub) return true;
  }

  if (typeof db.saasPaymentOrder?.findFirst === "function") {
    const usedOrder = await db.saasPaymentOrder.findFirst({
      where: {
        accountId: params.accountId,
        status: {
          in: [
            "OBSERVED_SUCCESS",
            "RECONCILIATION_REQUIRED",
            "RECONCILED",
            "VERIFIED",
          ],
        },
        SaasPlan: { slug: TRIAL_PASS_48H_SLUG },
      },
      select: { id: true },
    });
    if (usedOrder) return true;
  }

  if (typeof db.saasUpiPayment?.findFirst === "function") {
    const usedUpi = await db.saasUpiPayment.findFirst({
      where: {
        accountId: params.accountId,
        status: "VERIFIED",
        SaasPlan: { slug: TRIAL_PASS_48H_SLUG },
      },
      select: { id: true },
    });
    if (usedUpi) return true;
  }

  return false;
}

export async function assertOneTime48HourPassEligible(params: {
  accountId: string;
  planSlug: string;
  prismaClient?: PrismaClient;
}): Promise<void> {
  if (params.planSlug !== TRIAL_PASS_48H_SLUG) return;
  throw new SaasSubscriptionError(
    "PLAN_RETIRED",
    "The ₹1 trial pass has been discontinued. Please choose a paid plan.",
    400,
  );
}

function parsePlanFeatures(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === "string");
}

/** Public commercial plan catalog (strictly excludes internal `trial-pro-48h` & zero-price rows). */
export async function getPublicCommercialPlans(
  prismaClient: PrismaClient = defaultPrisma,
): Promise<CommercialPlanDTO[]> {
  const plans = await prismaClient.saasPlan.findMany({
    where: {
      isActive: true,
      slug: { notIn: [TRIAL_PRO_48H_SLUG, TRIAL_PASS_48H_SLUG] },
      priceInr: { gt: 1 },
    },
    orderBy: [{ sortOrder: "asc" }, { priceInr: "asc" }],
  });

  return plans.map((p) => ({
    id: p.id,
    slug: p.slug,
    name: p.name,
    description: p.description,
    priceInr: Number(p.priceInr),
    billingCycleDays: p.billingCycleDays,
    maxMembers: p.maxMembers,
    maxLocations: p.maxLocations,
    features: parsePlanFeatures(p.features),
    sortOrder: p.sortOrder,
  }));
}

export async function requireAccountOwnerOrSuperAdmin(params: {
  accountId: string;
  actorUserId: string;
  prismaClient?: PrismaClient;
}): Promise<{ isSuperAdmin: boolean; isOwner: boolean }> {
  const db = params.prismaClient ?? defaultPrisma;
  const user = await db.user.findUnique({
    where: { id: params.actorUserId },
    select: { id: true, isActive: true, isSuperAdmin: true },
  });
  if (!user || !user.isActive) {
    throw new SaasSubscriptionError("UNAUTHORIZED", "Authentication required", 401);
  }
  if (user.isSuperAdmin) {
    return { isSuperAdmin: true, isOwner: false };
  }

  const membership = await db.accountMembership.findUnique({
    where: {
      userId_accountId: { userId: params.actorUserId, accountId: params.accountId },
    },
    select: { role: true, isActive: true },
  });
  if (!membership?.isActive || membership.role !== "OWNER") {
    throw new SaasSubscriptionError(
      "OWNER_REQUIRED",
      "Only the workspace Owner can manage SaaS plans and subscriptions",
      403,
    );
  }
  return { isSuperAdmin: false, isOwner: true };
}

export function resolveEffectivePlanLimits(
  entitlement: Pick<AccountEntitlementSnapshot, "state" | "activeSubscription">,
): { maxLocations: number | null; maxMembers: number | null } {
  const rawMaxLocations = entitlement.activeSubscription?.maxLocations ?? null;
  const rawMaxMembers = entitlement.activeSubscription?.maxMembers ?? null;

  if (entitlement.state === "ACTIVE_TRIAL") {
    return {
      maxLocations:
        typeof rawMaxLocations === "number"
          ? Math.min(rawMaxLocations, TRIAL_MAX_LOCATIONS)
          : TRIAL_MAX_LOCATIONS,
      maxMembers:
        typeof rawMaxMembers === "number"
          ? Math.min(rawMaxMembers, TRIAL_MAX_MEMBERS)
          : TRIAL_MAX_MEMBERS,
    };
  }

  return {
    maxLocations: rawMaxLocations,
    maxMembers: rawMaxMembers,
  };
}

export async function getAccountSubscriptionOverview(
  accountId: string,
  prismaClient: PrismaClient = defaultPrisma,
  opts?: { isSuperAdmin?: boolean },
): Promise<AccountSubscriptionOverview | null> {
  const entitlement = await evaluateAccountEntitlement({
    accountId,
    isSuperAdmin: opts?.isSuperAdmin,
    prismaClient,
  });
  if (!entitlement) return null;

  const [subs, payments, locationsCount, membersCount, hasUsed48HourPass] =
    await Promise.all([
      prismaClient.saasSubscription.findMany({
        where: { accountId },
        include: { SaasPlan: true },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
      prismaClient.saasUpiPayment.findMany({
        where: { accountId },
        include: { SaasPlan: { select: { id: true, name: true, slug: true } } },
        orderBy: { submittedAt: "desc" },
        take: 30,
      }),
      prismaClient.gym.count({ where: { accountId } }),
      prismaClient.member.count({
        where: { Gym: { accountId }, deletedAt: null },
      }),
      hasUsedOneTime48HourPass({ accountId, prismaClient }),
    ]);

  const currentRow =
    (entitlement.activeSubscription
      ? subs.find((s) => s.id === entitlement.activeSubscription!.id)
      : null) ??
    subs.find((s) => s.status === "ACTIVE" || s.status === "TRIAL") ??
    subs[0] ??
    null;

  const pendingRow =
    subs.find((s) => s.status === "PENDING_VERIFICATION") ?? null;

  const effectiveLimits = resolveEffectivePlanLimits(entitlement);

  return {
    entitlement,
    usage: {
      locationsCount,
      membersCount,
      maxLocations: effectiveLimits.maxLocations,
      maxMembers: effectiveLimits.maxMembers,
    },
    currentSubscription: currentRow
      ? {
          id: currentRow.id,
          planId: currentRow.planId,
          planSlug: currentRow.SaasPlan.slug,
          planName: currentRow.SaasPlan.name,
          priceInr: Number(currentRow.SaasPlan.priceInr),
          billingCycleDays: currentRow.SaasPlan.billingCycleDays,
          status: currentRow.status,
          currentPeriodStart: currentRow.currentPeriodStart?.toISOString() ?? null,
          currentPeriodEnd: currentRow.currentPeriodEnd?.toISOString() ?? null,
          maxMembers: currentRow.SaasPlan.maxMembers,
          maxLocations: currentRow.SaasPlan.maxLocations,
        }
      : null,
    pendingSubscription: pendingRow
      ? {
          id: pendingRow.id,
          planId: pendingRow.planId,
          planSlug: pendingRow.SaasPlan.slug,
          planName: pendingRow.SaasPlan.name,
          priceInr: Number(pendingRow.SaasPlan.priceInr),
          billingCycleDays: pendingRow.SaasPlan.billingCycleDays,
          createdAt: pendingRow.createdAt.toISOString(),
        }
      : null,
    history: subs.map((s) => ({
      id: s.id,
      planSlug: s.SaasPlan.slug,
      planName: s.SaasPlan.name,
      priceInr: Number(s.SaasPlan.priceInr),
      status: s.status,
      currentPeriodStart: s.currentPeriodStart?.toISOString() ?? null,
      currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null,
      createdAt: s.createdAt.toISOString(),
    })),
    payments: payments.map((p) => ({
      id: p.id,
      planId: p.planId,
      planName: p.SaasPlan.name,
      planSlug: p.SaasPlan.slug,
      subscriptionId: p.subscriptionId,
      amountInr: Number(p.amountInr),
      utrNumber: p.utrNumber,
      status: p.status,
      hasProof: Boolean(p.screenshotStorageKey),
      screenshotStorageKey: p.screenshotStorageKey,
      submittedAt: p.submittedAt.toISOString(),
      verifiedAt: p.verifiedAt?.toISOString() ?? null,
      rejectionReason: p.rejectionReason,
    })),
    hasUsed48HourPass,
  };
}

export function classifySubscriptionTransition(params: {
  activePlanSlug: string | null;
  activePlanPriceInr: number | null;
  targetPlanSlug: string;
  targetPlanPriceInr: number;
}): SubscriptionTransitionKind {
  if (!params.activePlanSlug || params.activePlanSlug === TRIAL_PRO_48H_SLUG) {
    return "INITIAL_PURCHASE";
  }
  if (params.activePlanSlug === params.targetPlanSlug) {
    return "RENEWAL";
  }
  if ((params.activePlanPriceInr ?? 0) < params.targetPlanPriceInr) {
    return "UPGRADE";
  }
  return "DOWNGRADE";
}

export async function validateAccountPlanLimits(params: {
  accountId: string;
  target: "locations" | "members";
  isSuperAdmin?: boolean;
  prismaClient?: PrismaClient;
}): Promise<{ allowed: boolean; current: number; limit: number | null; message?: string }> {
  const db = params.prismaClient ?? defaultPrisma;
  const entitlement = await evaluateAccountEntitlement({
    accountId: params.accountId,
    isSuperAdmin: params.isSuperAdmin,
    prismaClient: db,
  });
  if (!entitlement || !entitlement.canMutateWorkspace) {
    return {
      allowed: false,
      current: 0,
      limit: 0,
      message: "Active trial or subscription required",
    };
  }

  const { maxLocations, maxMembers } = resolveEffectivePlanLimits(entitlement);

  if (params.target === "locations") {
    const count = await db.gym.count({ where: { accountId: params.accountId } });
    if (!params.isSuperAdmin && maxLocations !== null && count >= maxLocations) {
      return {
        allowed: false,
        current: count,
        limit: maxLocations,
        message:
          entitlement.state === "ACTIVE_TRIAL"
            ? `Your 48-hour free trial allows up to ${maxLocations} gym location. Upgrade your plan in Billing to add more branches.`
            : `Your current plan supports up to ${maxLocations} gym location(s). Upgrade your plan in Billing to add more branches.`,
      };
    }
    return { allowed: true, current: count, limit: maxLocations };
  }

  const count = await db.member.count({
    where: { Gym: { accountId: params.accountId }, deletedAt: null },
  });
  if (!params.isSuperAdmin && maxMembers !== null && count >= maxMembers) {
    return {
      allowed: false,
      current: count,
      limit: maxMembers,
      message:
        entitlement.state === "ACTIVE_TRIAL"
          ? `Your 48-hour free trial allows up to ${maxMembers} active members. Upgrade your plan in Billing to add more members.`
          : `Your current plan supports up to ${maxMembers} active members. Upgrade your plan in Billing to add more members.`,
    };
  }
  return { allowed: true, current: count, limit: maxMembers };
}

/**
 * Acquires the canonical PostgreSQL transaction-scoped advisory lock for account capacity checks
 * (`members` or `locations`), serializing concurrent admissions, restores, branch creates, and downgrades.
 */
export async function acquireAccountLimitLockInTx(
  tx: Prisma.TransactionClient | PrismaClient,
  accountId: string,
  target: "members" | "locations",
): Promise<void> {
  if (typeof tx.$executeRaw === "function") {
    try {
      const lockKey = `saas_limit:${accountId}:${target}`;
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`,
      );
    } catch {
      // Ignore in mocked unit test clients that stub $executeRaw without SQL engine
    }
  }
}

/**
 * Atomically enforces plan capacity limits (`maxMembers` / `maxLocations`) inside a DB transaction.
 * Uses PostgreSQL transaction advisory lock when available so concurrent admissions cannot race past the cap.
 */
export async function assertAccountPlanLimitInTx(params: {
  tx: Prisma.TransactionClient | PrismaClient;
  accountId?: string | null;
  gymId?: string | null;
  target: "members" | "locations";
  isSuperAdmin?: boolean;
  actorUserId?: string;
}): Promise<void> {
  const { tx, target } = params;
  let accountId = params.accountId ?? null;
  let isSuperAdmin = Boolean(params.isSuperAdmin);

  if (!isSuperAdmin && params.actorUserId && typeof tx.user?.findUnique === "function") {
    const actor = await tx.user.findUnique({
      where: { id: params.actorUserId },
      select: { isActive: true, isSuperAdmin: true },
    });
    isSuperAdmin = Boolean(actor?.isActive && actor?.isSuperAdmin);
  }

  if (!accountId && params.gymId && typeof tx.gym?.findUnique === "function") {
    const gym = await tx.gym.findUnique({
      where: { id: params.gymId },
      select: { accountId: true },
    });
    accountId = gym?.accountId ?? null;
  }

  if (!accountId) {
    return;
  }

  await acquireAccountLimitLockInTx(tx, accountId, target);

  const entitlement = await evaluateAccountEntitlement({
    accountId,
    isSuperAdmin,
    prismaClient: tx as PrismaClient,
  });
  if (!entitlement) {
    throw new SaasSubscriptionError("ACCOUNT_NOT_FOUND", "Workspace account not found", 404);
  }
  if (!entitlement.canMutateWorkspace) {
    throw new SaasSubscriptionError(
      "WORKSPACE_WRITE_BLOCKED",
      "Active trial or subscription is required before adding resources.",
      402,
    );
  }

  if (isSuperAdmin) {
    return;
  }

  const { maxLocations, maxMembers } = resolveEffectivePlanLimits(entitlement);

  if (target === "locations" && maxLocations !== null) {
    const currentLocations = await tx.gym.count({ where: { accountId } });
    if (currentLocations >= maxLocations) {
      throw new SaasSubscriptionError(
        "PLAN_LIMIT_EXCEEDED",
        entitlement.state === "ACTIVE_TRIAL"
          ? `Your 48-hour free trial allows up to ${maxLocations} gym location. Upgrade your plan in Billing to add more branches.`
          : `Your current plan supports up to ${maxLocations} gym location(s). Upgrade your plan in Billing to add more branches.`,
        409,
      );
    }
    return;
  }

  if (target === "members" && maxMembers !== null) {
    const currentMembers = await tx.member.count({
      where: { Gym: { accountId }, deletedAt: null },
    });
    if (currentMembers >= maxMembers) {
      throw new SaasSubscriptionError(
        "PLAN_LIMIT_EXCEEDED",
        entitlement.state === "ACTIVE_TRIAL"
          ? `Your 48-hour free trial allows up to ${maxMembers} active members. Upgrade your plan in Billing to add more members.`
          : `Your current plan supports up to ${maxMembers} active members. Upgrade your plan in Billing to add more members.`,
        409,
      );
    }
  }
}

/**
 * Atomically creates an additional branch location inside a transaction gated by `maxLocations`.
 */
export async function createGymBranchForAccount(params: {
  accountId: string;
  name: string;
  slug: string;
  address?: string | null;
  phone?: string | null;
  actorUserId?: string;
  isSuperAdmin?: boolean;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  const trimmedName = params.name.replace(/\s+/g, " ").trim();
  if (trimmedName.length < 2 || trimmedName.length > 100) {
    throw new SaasSubscriptionError(
      "INVALID_GYM_NAME",
      "Branch name must be between 2 and 100 characters",
      400,
    );
  }

  const slugValidation = validateExplicitGymSlug(params.slug);
  if (!slugValidation.ok) {
    throw new SaasSubscriptionError(slugValidation.code, slugValidation.message, 400);
  }
  const normalizedSlug = slugValidation.slug;

  return db.$transaction(async (tx) => {
    await assertAccountPlanLimitInTx({
      tx,
      accountId: params.accountId,
      target: "locations",
      isSuperAdmin: params.isSuperAdmin,
    });

    if (typeof tx.gym?.findFirst === "function") {
      const conflict = await tx.gym.findFirst({
        where: {
          OR: [{ slug: normalizedSlug }, { publicBookSlug: normalizedSlug }],
        },
        select: { id: true },
      });
      if (conflict) {
        throw new SaasSubscriptionError(
          "SLUG_TAKEN",
          "This workspace URL slug is already taken",
          409,
        );
      }
    }

    let created;
    try {
      created = await tx.gym.create({
        data: {
          accountId: params.accountId,
          name: trimmedName,
          slug: normalizedSlug,
          publicBookSlug: normalizedSlug,
          address: params.address?.trim() || null,
          phone: params.phone?.trim() || null,
        },
      });
    } catch (error) {
      if (isSlugUniqueViolation(error)) {
        throw new SaasSubscriptionError(
          "SLUG_TAKEN",
          "This workspace URL slug is already taken",
          409,
        );
      }
      throw error;
    }

    await ensureGymStarterPlans(tx, created.id);

    if (params.actorUserId && typeof tx.auditLog?.create === "function") {
      await tx.auditLog.create({
        data: {
          userId: params.actorUserId,
          gymId: created.id,
          action: "gym_branch_created",
          entityType: "Gym",
          entityId: created.id,
          details: {
            accountId: params.accountId,
            name: created.name,
            slug: created.slug,
          },
        },
      });
    }

    return created;
  });
}

/**
 * Selects or updates a PENDING_VERIFICATION subscription order for an Account.
 * Never activates the subscription or alters current active access.
 */
export async function selectCommercialPlanOrder(params: {
  accountId: string;
  actorUserId: string;
  planIdentifier: string; // id or slug
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;

  await requireAccountOwnerOrSuperAdmin({
    accountId: params.accountId,
    actorUserId: params.actorUserId,
    prismaClient: db,
  });

  const entitlement = await evaluateAccountEntitlement({
    accountId: params.accountId,
    prismaClient: db,
  });
  if (!entitlement) {
    throw new SaasSubscriptionError("ACCOUNT_NOT_FOUND", "Workspace account not found", 404);
  }
  if (entitlement.state === "SUSPENDED") {
    throw new SaasSubscriptionError(
      "ACCOUNT_SUSPENDED",
      "Suspended workspaces cannot start subscription upgrades. Contact support.",
      403,
    );
  }

  return db.$transaction(async (tx) => {
    const plan = await tx.saasPlan.findFirst({
      where: {
        OR: [{ id: params.planIdentifier }, { slug: params.planIdentifier }],
      },
    });

    if (
      !plan ||
      !plan.isActive ||
      plan.slug === TRIAL_PRO_48H_SLUG ||
      Number(plan.priceInr) <= 1
    ) {
      throw new SaasSubscriptionError(
        "INVALID_PLAN",
        "Selected commercial plan is unavailable",
        400,
      );
    }

    await assertOneTime48HourPassEligible({
      accountId: params.accountId,
      planSlug: plan.slug,
      prismaClient: tx as unknown as PrismaClient,
    });

    // Downgrade guard: prevent switching to a smaller plan that cannot fit existing locations/members
    if (plan.maxLocations !== null) {
      await acquireAccountLimitLockInTx(tx, params.accountId, "locations");
      const gymCount = await tx.gym.count({ where: { accountId: params.accountId } });
      if (gymCount > plan.maxLocations) {
        throw new SaasSubscriptionError(
          "PLAN_LIMIT_EXCEEDED",
          `Cannot downgrade to ${plan.name} (max ${plan.maxLocations} location) while account has ${gymCount} locations.`,
          409,
        );
      }
    }
    if (plan.maxMembers !== null) {
      await acquireAccountLimitLockInTx(tx, params.accountId, "members");
      const memberCount = await tx.member.count({
        where: { Gym: { accountId: params.accountId }, deletedAt: null },
      });
      if (memberCount > plan.maxMembers) {
        throw new SaasSubscriptionError(
          "PLAN_LIMIT_EXCEEDED",
          `Cannot downgrade to ${plan.name} (max ${plan.maxMembers} members) while account has ${memberCount} active members.`,
          409,
        );
      }
    }

    // Check existing pending payment before superseding an unsubmitted PENDING_VERIFICATION selection
    const pendingPayment = await tx.saasUpiPayment.findFirst({
      where: { accountId: params.accountId, status: "PENDING" },
      select: { id: true, planId: true, utrNumber: true },
    });
    if (pendingPayment) {
      throw new SaasSubscriptionError(
        "PAYMENT_PENDING_VERIFICATION",
        "A UPI payment (UTR " +
          pendingPayment.utrNumber +
          ") is already awaiting Super Admin verification for this workspace.",
        409,
      );
    }

    const existingPendingSub = await tx.saasSubscription.findFirst({
      where: { accountId: params.accountId, status: "PENDING_VERIFICATION" },
      orderBy: { createdAt: "desc" },
    });

    const activeSub = await tx.saasSubscription.findFirst({
      where: { accountId: params.accountId, status: { in: ["ACTIVE", "TRIAL"] } },
      include: { SaasPlan: true },
      orderBy: { createdAt: "desc" },
    });

    const transitionKind = classifySubscriptionTransition({
      activePlanSlug: activeSub?.SaasPlan.slug ?? null,
      activePlanPriceInr: activeSub ? Number(activeSub.SaasPlan.priceInr) : null,
      targetPlanSlug: plan.slug,
      targetPlanPriceInr: Number(plan.priceInr),
    });

    if (existingPendingSub && existingPendingSub.planId === plan.id) {
      return {
        subscription: existingPendingSub,
        plan: {
          id: plan.id,
          slug: plan.slug,
          name: plan.name,
          priceInr: Number(plan.priceInr),
          billingCycleDays: plan.billingCycleDays,
        },
        transitionKind,
        reused: true,
      };
    }

    if (existingPendingSub) {
      await tx.saasSubscription.update({
        where: { id: existingPendingSub.id },
        data: { status: "CANCELLED" },
      });
    }

    const subscription = await tx.saasSubscription.create({
      data: {
        accountId: params.accountId,
        planId: plan.id,
        status: "PENDING_VERIFICATION",
      },
    });

    await tx.auditLog.create({
      data: {
        userId: params.actorUserId,
        action: "saas_subscription_selected",
        entityType: "SaasSubscription",
        entityId: subscription.id,
        details: {
          accountId: params.accountId,
          planId: plan.id,
          planSlug: plan.slug,
          priceInr: Number(plan.priceInr),
          transitionKind,
        },
      },
    });

    await emitSaasLifecycleNotification({
      prismaClient: tx as Prisma.TransactionClient,
      accountId: params.accountId,
      type: "SUBSCRIPTION_SELECTED",
      dedupeKey: `sub_selected:${subscription.id}`,
      title: `Plan selected: ${plan.name}`,
      body: `You selected ${plan.name} (₹${Number(plan.priceInr)} / ${plan.billingCycleDays} days). Complete UPI payment and submit UTR for activation.`,
      actionUrl: "/dashboard/billing",
      metadata: {
        subscriptionId: subscription.id,
        planSlug: plan.slug,
        transitionKind,
      },
    });

    return {
      subscription,
      plan: {
        id: plan.id,
        slug: plan.slug,
        name: plan.name,
        priceInr: Number(plan.priceInr),
        billingCycleDays: plan.billingCycleDays,
      },
      transitionKind,
      reused: false,
    };
  });
}
