/**
 * GymOS Phase D7: Super Admin Platform Administration Service.
 *
 * Modules: Overview Stats + Health, Gym Directory, Owner Directory, Subscription & Trial Management,
 * Commercial Plan Management, Manual UPI Payment Verification Queue, Support Tickets,
 * Audit Logs, Security Events.
 *
 * Security invariants:
 * - Every caller MUST pass active Super Admin verification before invoking these methods.
 * - Preserves tenant data isolation (no gym member PII tables leaked into platform views).
 * - All financial / lifecycle mutations run in PG `$transaction` with immutable `AuditLog` entries.
 */
import {
  Prisma,
  type AdminTaskPriority,
  type ErrorLogSource,
  type PrismaClient,
  type SaasUpiPaymentStatus,
  type SupportTicketStatus,
  type TenantStatus,
} from "@prisma/client";
import { prisma as defaultPrisma } from "@/lib/prisma";
import { TRIAL_PRO_48H_SLUG } from "../../../../prisma/seed-gymos";
import { getPrivateStorageAdapter } from "@/lib/storage/private-storage";
import { parseTenantStorageKey } from "@/lib/storage/object-keys";
import { StorageError, type PrivateStorageAdapter } from "@/lib/storage/types";

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

export function parsePagination(searchParams: URLSearchParams) {
  const rawPage = Number(searchParams.get("page") ?? 1);
  const rawLimit = Number(searchParams.get("limit") ?? DEFAULT_PAGE_SIZE);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.trunc(rawPage) : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(MAX_PAGE_SIZE, Math.trunc(rawLimit))
      : DEFAULT_PAGE_SIZE;
  const skip = (page - 1) * limit;
  const q = (searchParams.get("q") ?? "").trim();
  return { page, limit, skip, q };
}

export async function getPlatformOverview(prismaClient: PrismaClient = defaultPrisma) {
  let dbHealthy = false;
  let dbNow = new Date();
  try {
    const rows = await prismaClient.$queryRaw<Array<{ dbNow: Date }>>(
      Prisma.sql`SELECT NOW() AS "dbNow"`,
    );
    dbHealthy = true;
    if (rows?.[0]?.dbNow) dbNow = new Date(rows[0].dbNow);
  } catch {
    dbHealthy = false;
  }

  const threeDaysAhead = new Date(dbNow.getTime() + 3 * 86_400_000);

  const [
    totalGyms,
    activeGyms,
    trialGyms,
    expiredGyms,
    suspendedGyms,
    pendingPayments,
    verifiedPayments,
    rejectedPayments,
    activeSubscriptions,
    expiringSubscriptions,
    openTickets,
    recentErrors,
  ] = await Promise.all([
    prismaClient.gym.count({ where: { isDemo: false } }),
    prismaClient.gym.count({
      where: { isDemo: false, Account: { status: "ACTIVE" } },
    }),
    prismaClient.gym.count({
      where: { isDemo: false, Account: { status: "TRIAL" } },
    }),
    prismaClient.gym.count({
      where: { isDemo: false, Account: { status: "EXPIRED" } },
    }),
    prismaClient.gym.count({
      where: { isDemo: false, Account: { status: "SUSPENDED" } },
    }),
    prismaClient.saasUpiPayment.count({ where: { status: "PENDING" } }),
    prismaClient.saasUpiPayment.count({ where: { status: "VERIFIED" } }),
    prismaClient.saasUpiPayment.count({ where: { status: "REJECTED" } }),
    prismaClient.saasSubscription.count({
      where: {
        status: "ACTIVE",
        OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: dbNow } }],
      },
    }),
    prismaClient.saasSubscription.count({
      where: {
        status: "ACTIVE",
        currentPeriodEnd: { gt: dbNow, lte: threeDaysAhead },
      },
    }),
    prismaClient.supportTicket.count({
      where: { status: { in: ["OPEN", "IN_PROGRESS"] } },
    }),
    prismaClient.errorLog.count({
      where: { createdAt: { gte: new Date(dbNow.getTime() - 24 * 3600_000) } },
    }),
  ]);

  return {
    stats: {
      totalGyms,
      activeGyms,
      trialGyms,
      expiredGyms,
      suspendedGyms,
      pendingPayments,
      verifiedPayments,
      rejectedPayments,
      activeSubscriptions,
      expiringSubscriptions,
      openTickets,
      recentErrors24h: recentErrors,
    },
    health: {
      database: dbHealthy ? "healthy" : "unhealthy",
      timestamp: dbNow.toISOString(),
    },
  };
}

export async function listPlatformGyms(params: {
  page: number;
  limit: number;
  skip: number;
  q?: string;
  status?: TenantStatus;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  const where: Prisma.GymWhereInput = {
    ...(params.status ? { Account: { status: params.status } } : {}),
    ...(params.q
      ? {
          OR: [
            { name: { contains: params.q, mode: "insensitive" } },
            { slug: { contains: params.q, mode: "insensitive" } },
            { email: { contains: params.q, mode: "insensitive" } },
            { Account: { name: { contains: params.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    db.gym.findMany({
      where,
      skip: params.skip,
      take: params.limit,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        slug: true,
        email: true,
        phone: true,
        isDemo: true,
        createdAt: true,
        Account: {
          select: {
            id: true,
            name: true,
            status: true,
            trialExpiresAt: true,
          },
        },
        _count: { select: { Member: true } },
      },
    }),
    db.gym.count({ where }),
  ]);

  return {
    items: items.map((g) => ({
      id: g.id,
      name: g.name,
      slug: g.slug,
      email: g.email,
      phone: g.phone,
      isDemo: g.isDemo,
      createdAt: g.createdAt.toISOString(),
      memberCount: g._count.Member,
      account: {
        id: g.Account.id,
        name: g.Account.name,
        status: g.Account.status,
        trialExpiresAt: g.Account.trialExpiresAt?.toISOString() ?? null,
      },
    })),
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}

export async function listPlatformOwners(params: {
  page: number;
  limit: number;
  skip: number;
  q?: string;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  const where: Prisma.AccountMembershipWhereInput = {
    role: "OWNER",
    ...(params.q
      ? {
          OR: [
            { User: { name: { contains: params.q, mode: "insensitive" } } },
            { User: { email: { contains: params.q, mode: "insensitive" } } },
            { Account: { name: { contains: params.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    db.accountMembership.findMany({
      where,
      skip: params.skip,
      take: params.limit,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        role: true,
        isActive: true,
        createdAt: true,
        User: {
          select: {
            id: true,
            name: true,
            email: true,
            contactNumber: true,
            isActive: true,
            isSuperAdmin: true,
          },
        },
        Account: {
          select: {
            id: true,
            name: true,
            status: true,
            trialExpiresAt: true,
          },
        },
      },
    }),
    db.accountMembership.count({ where }),
  ]);

  return {
    items: items.map((row) => ({
      membershipId: row.id,
      role: row.role,
      membershipActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
      user: row.User,
      account: {
        id: row.Account.id,
        name: row.Account.name,
        status: row.Account.status,
        trialExpiresAt: row.Account.trialExpiresAt?.toISOString() ?? null,
      },
    })),
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}

export async function listPlatformSubscriptions(params: {
  page: number;
  limit: number;
  skip: number;
  q?: string;
  status?: string;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  const where: Prisma.SaasSubscriptionWhereInput = {
    ...(params.status ? { status: params.status as never } : {}),
    ...(params.q
      ? {
          OR: [
            { Account: { name: { contains: params.q, mode: "insensitive" } } },
            { SaasPlan: { name: { contains: params.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    db.saasSubscription.findMany({
      where,
      skip: params.skip,
      take: params.limit,
      orderBy: { createdAt: "desc" },
      include: {
        Account: {
          select: { id: true, name: true, status: true, trialExpiresAt: true },
        },
        SaasPlan: {
          select: { id: true, slug: true, name: true, priceInr: true },
        },
      },
    }),
    db.saasSubscription.count({ where }),
  ]);

  return {
    items: items.map((s) => ({
      id: s.id,
      status: s.status,
      currentPeriodStart: s.currentPeriodStart?.toISOString() ?? null,
      currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null,
      createdAt: s.createdAt.toISOString(),
      account: {
        id: s.Account.id,
        name: s.Account.name,
        status: s.Account.status,
        trialExpiresAt: s.Account.trialExpiresAt?.toISOString() ?? null,
      },
      plan: {
        id: s.SaasPlan.id,
        slug: s.SaasPlan.slug,
        name: s.SaasPlan.name,
        priceInr: Number(s.SaasPlan.priceInr),
      },
    })),
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}

export async function extendAccountTrialBySuperAdmin(params: {
  accountId: string;
  actorUserId: string;
  extraHours: number;
  reason: string;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  const hours = Math.min(720, Math.max(1, Math.trunc(params.extraHours)));

  return db.$transaction(async (tx) => {
    const account = await tx.account.findUnique({
      where: { id: params.accountId },
      select: { id: true, status: true, trialStartedAt: true, trialExpiresAt: true },
    });
    if (!account) {
      throw new Error("ACCOUNT_NOT_FOUND");
    }

    const clockRows = await tx.$queryRaw<Array<{ dbNow: Date; baseStart: Date; newExpiry: Date }>>(
      Prisma.sql`
        SELECT
          NOW()::timestamptz AS "dbNow",
          COALESCE(${account.trialStartedAt}::timestamptz, NOW()) AS "baseStart",
          (GREATEST(COALESCE(${account.trialExpiresAt}::timestamptz, NOW()), NOW()) + (${hours}::int * INTERVAL '1 hour'))::timestamptz AS "newExpiry"
      `,
    );
    const dbNow = clockRows?.[0]?.dbNow ? new Date(clockRows[0].dbNow) : new Date();
    const baseStart = new Date(clockRows[0].baseStart);
    const newExpiry = new Date(clockRows[0].newExpiry);

    // Ensure Account_trial_min_48h_check constraint holds even if trialStartedAt was previously null
    const finalExpiry =
      newExpiry.getTime() < baseStart.getTime() + 48 * 3600_000
        ? new Date(baseStart.getTime() + (48 + hours) * 3600_000)
        : newExpiry;

    // Never downgrade an ACTIVE paid subscription account into TRIAL status
    const activePaidSub =
      typeof tx.saasSubscription?.findFirst === "function"
        ? await tx.saasSubscription.findFirst({
            where: {
              accountId: account.id,
              status: "ACTIVE",
              OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: dbNow } }],
            },
            select: { id: true },
          })
        : null;

    const preservedStatus: TenantStatus = activePaidSub ? "ACTIVE" : "TRIAL";

    const updated = await tx.account.update({
      where: { id: account.id },
      data: {
        status: preservedStatus,
        trialStartedAt: baseStart,
        trialExpiresAt: finalExpiry,
        trialExtendedById: params.actorUserId,
        trialExtensionNotes: params.reason.trim(),
        suspendedAt: null,
        suspensionReason: null,
      },
    });

    await tx.saasSubscription.updateMany({
      where: { accountId: account.id, status: "TRIAL" },
      data: { currentPeriodEnd: finalExpiry },
    });

    await tx.auditLog.create({
      data: {
        userId: params.actorUserId,
        action: "platform_trial_extended",
        entityType: "Account",
        entityId: account.id,
        details: {
          extraHours: hours,
          newTrialExpiresAt: finalExpiry.toISOString(),
          resultingAccountStatus: preservedStatus,
          reason: params.reason.trim(),
        },
      },
    });

    return updated;
  });
}

export async function setAccountSuspensionBySuperAdmin(params: {
  accountId: string;
  actorUserId: string;
  suspend: boolean;
  reason: string;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;

  return db.$transaction(async (tx) => {
    const account = await tx.account.findUnique({
      where: { id: params.accountId },
      select: { id: true, status: true, trialExpiresAt: true },
    });
    if (!account) {
      throw new Error("ACCOUNT_NOT_FOUND");
    }

    const clockRows =
      typeof tx.$queryRaw === "function"
        ? await tx.$queryRaw<Array<{ dbNow: Date }>>(Prisma.sql`SELECT NOW()::timestamptz AS "dbNow"`).catch(() => [])
        : [];
    const dbNow = clockRows?.[0]?.dbNow ? new Date(clockRows[0].dbNow) : new Date();

    let nextStatus: TenantStatus = "SUSPENDED";
    if (!params.suspend) {
      const hasActivePaid = await tx.saasSubscription.findFirst({
        where: {
          accountId: account.id,
          status: "ACTIVE",
          OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: dbNow } }],
        },
        select: { id: true },
      });
      if (hasActivePaid) {
        nextStatus = "ACTIVE";
      } else if (account.trialExpiresAt && account.trialExpiresAt.getTime() > dbNow.getTime()) {
        nextStatus = "TRIAL";
      } else {
        nextStatus = "EXPIRED";
      }
    }

    const updated = await tx.account.update({
      where: { id: account.id },
      data: params.suspend
        ? {
            status: "SUSPENDED",
            suspendedAt: dbNow,
            suspensionReason: params.reason.trim(),
          }
        : {
            status: nextStatus,
            suspendedAt: null,
            suspensionReason: null,
          },
    });

    await tx.auditLog.create({
      data: {
        userId: params.actorUserId,
        action: params.suspend ? "platform_account_suspended" : "platform_account_unsuspended",
        entityType: "Account",
        entityId: account.id,
        details: {
          nextStatus: updated.status,
          reason: params.reason.trim(),
        },
      },
    });

    return updated;
  });
}

export async function listAllSaasPlansForPlatform(
  prismaClient: PrismaClient = defaultPrisma,
) {
  const rows = await prismaClient.saasPlan.findMany({
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return rows.map((p) => ({
    ...p,
    priceInr: Number(p.priceInr),
    isInternalTrial: p.slug === TRIAL_PRO_48H_SLUG,
  }));
}

export async function upsertCommercialPlanBySuperAdmin(params: {
  actorUserId: string;
  slug: string;
  name: string;
  description?: string | null;
  priceInr: number;
  billingCycleDays: number;
  maxMembers?: number | null;
  maxLocations?: number | null;
  features?: string[];
  isActive?: boolean;
  sortOrder?: number;
  prismaClient?: PrismaClient;
}) {
  const normalizedSlug = params.slug.trim().toLowerCase();
  if (normalizedSlug === TRIAL_PRO_48H_SLUG) {
    throw new Error("INTERNAL_TRIAL_PLAN_LOCKED");
  }
  if (params.priceInr <= 0) {
    throw new Error("COMMERCIAL_PRICE_REQUIRED");
  }
  const db = params.prismaClient ?? defaultPrisma;

  return db.$transaction(async (tx) => {
    const plan = await tx.saasPlan.upsert({
      where: { slug: normalizedSlug },
      create: {
        slug: normalizedSlug,
        name: params.name.trim(),
        description: params.description?.trim() || null,
        priceInr: params.priceInr,
        billingCycleDays: params.billingCycleDays,
        maxMembers: params.maxMembers ?? null,
        maxLocations: params.maxLocations ?? null,
        features: params.features ?? [],
        isActive: params.isActive !== false,
        sortOrder: params.sortOrder ?? 10,
      },
      update: {
        name: params.name.trim(),
        description: params.description?.trim() || null,
        priceInr: params.priceInr,
        billingCycleDays: params.billingCycleDays,
        maxMembers: params.maxMembers ?? null,
        maxLocations: params.maxLocations ?? null,
        ...(params.features ? { features: params.features } : {}),
        ...(params.isActive !== undefined ? { isActive: params.isActive } : {}),
        ...(params.sortOrder !== undefined ? { sortOrder: params.sortOrder } : {}),
      },
    });

    await tx.auditLog.create({
      data: {
        userId: params.actorUserId,
        action: "platform_plan_upserted",
        entityType: "SaasPlan",
        entityId: plan.id,
        details: {
          slug: plan.slug,
          priceInr: Number(plan.priceInr),
          isActive: plan.isActive,
        },
      },
    });

    return {
      ...plan,
      priceInr: Number(plan.priceInr),
    };
  });
}

export async function listPlatformUpiPayments(params: {
  page: number;
  limit: number;
  skip: number;
  status?: SaasUpiPaymentStatus;
  gymId?: string;
  q?: string;
  from?: string;
  to?: string;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  const where: Prisma.SaasUpiPaymentWhereInput = {
    ...(params.status ? { status: params.status } : {}),
    ...(params.gymId ? { Account: { Gym: { some: { id: params.gymId } } } } : {}),
    ...(params.from || params.to
      ? {
          submittedAt: {
            ...(params.from ? { gte: new Date(params.from) } : {}),
            ...(params.to ? { lte: new Date(params.to) } : {}),
          },
        }
      : {}),
    ...(params.q
      ? {
          OR: [
            { utrNumber: { contains: params.q, mode: "insensitive" } },
            { Account: { name: { contains: params.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    db.saasUpiPayment.findMany({
      where,
      skip: params.skip,
      take: params.limit,
      orderBy: { submittedAt: "desc" },
      include: {
        Account: {
          select: {
            id: true,
            name: true,
            status: true,
            Gym: { select: { id: true, name: true, slug: true }, take: 3 },
          },
        },
        SaasPlan: { select: { id: true, slug: true, name: true } },
        SubmittedByUser: { select: { id: true, name: true, email: true } },
        VerifiedByUser: { select: { id: true, name: true, email: true } },
      },
    }),
    db.saasUpiPayment.count({ where }),
  ]);

  return {
    items: items.map((p) => ({
      id: p.id,
      status: p.status,
      amountInr: Number(p.amountInr),
      utrNumber: p.utrNumber,
      payerName: p.payerName,
      screenshotStorageKey: p.screenshotStorageKey,
      submittedAt: p.submittedAt.toISOString(),
      verifiedAt: p.verifiedAt?.toISOString() ?? null,
      rejectionReason: p.rejectionReason,
      notes: p.notes,
      account: p.Account,
      plan: p.SaasPlan,
      submittedBy: p.SubmittedByUser,
      verifiedBy: p.VerifiedByUser,
    })),
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}

export async function signProofUrlForSuperAdmin(
  key: string,
  prismaClient: PrismaClient = defaultPrisma,
  storageAdapter?: PrivateStorageAdapter,
) {
  const parsed = parseTenantStorageKey(key);
  if (parsed.kind !== "saas_upi_proof") {
    throw new StorageError("STORAGE_VALIDATION_ERROR", "Invalid proof key", 400);
  }

  const payment = await prismaClient.saasUpiPayment.findFirst({
    where: {
      id: parsed.entityId,
      accountId: parsed.accountId,
      screenshotStorageKey: parsed.key,
    },
    select: { id: true },
  });
  if (!payment) {
    throw new StorageError(
      "STORAGE_NOT_FOUND",
      "Payment proof record not found",
      404,
    );
  }

  const adapter = storageAdapter ?? getPrivateStorageAdapter();
  if (typeof adapter.privateObjectExists === "function") {
    const exists = await adapter.privateObjectExists(parsed.key);
    if (!exists) {
      throw new StorageError(
        "STORAGE_NOT_FOUND",
        "Payment proof object not found in private storage",
        404,
      );
    }
  }

  return adapter.createSignedReadUrl({
    key: parsed.key,
    expiresInSeconds: 120,
  });
}

export async function listPlatformSupportTickets(params: {
  page: number;
  limit: number;
  skip: number;
  status?: SupportTicketStatus;
  priority?: AdminTaskPriority;
  q?: string;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  const where: Prisma.SupportTicketWhereInput = {
    ...(params.status ? { status: params.status } : {}),
    ...(params.priority ? { priority: params.priority } : {}),
    ...(params.q
      ? {
          OR: [
            { subject: { contains: params.q, mode: "insensitive" } },
            { message: { contains: params.q, mode: "insensitive" } },
            { Account: { name: { contains: params.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    db.supportTicket.findMany({
      where,
      skip: params.skip,
      take: params.limit,
      orderBy: { createdAt: "desc" },
      include: {
        Account: { select: { id: true, name: true, status: true } },
        Gym: { select: { id: true, name: true, slug: true } },
        CreatedByUser: { select: { id: true, name: true, email: true } },
      },
    }),
    db.supportTicket.count({ where }),
  ]);

  return {
    items: items.map((t) => ({
      ...t,
      resolvedAt: t.resolvedAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    })),
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}

export async function listPlatformAuditAndSecurityLogs(params: {
  page: number;
  limit: number;
  skip: number;
  q?: string;
  entityType?: string;
  errorSource?: ErrorLogSource;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  const auditWhere: Prisma.AuditLogWhereInput = {
    ...(params.entityType ? { entityType: params.entityType } : {}),
    ...(params.q
      ? {
          OR: [
            { action: { contains: params.q, mode: "insensitive" } },
            { entityType: { contains: params.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [auditItems, auditTotal, errorEvents] = await Promise.all([
    db.auditLog.findMany({
      where: auditWhere,
      skip: params.skip,
      take: params.limit,
      orderBy: { createdAt: "desc" },
      include: {
        User: { select: { id: true, name: true, email: true, isSuperAdmin: true } },
        Gym: { select: { id: true, name: true, slug: true } },
      },
    }),
    db.auditLog.count({ where: auditWhere }),
    db.errorLog.findMany({
      where: params.errorSource ? { source: params.errorSource } : undefined,
      orderBy: { createdAt: "desc" },
      take: 25,
      select: {
        id: true,
        source: true,
        code: true,
        message: true,
        route: true,
        createdAt: true,
      },
    }),
  ]);

  return {
    auditLogs: auditItems.map((a) => ({
      id: a.id,
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      details: a.details,
      createdAt: a.createdAt.toISOString(),
      user: a.User,
      gym: a.Gym,
    })),
    securityAndErrorEvents: errorEvents.map((e) => ({
      ...e,
      createdAt: e.createdAt.toISOString(),
    })),
    pagination: {
      page: params.page,
      limit: params.limit,
      total: auditTotal,
      totalPages: Math.max(1, Math.ceil(auditTotal / params.limit)),
    },
  };
}
