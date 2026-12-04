import { randomUUID } from "node:crypto";
import type { Plan, Prisma, PrismaClient } from "@prisma/client";
import { getMembershipDuration } from "@/lib/business-rules";
import { inferPlanFromAmount } from "@/lib/services/plan-inference";

type DbClient = Prisma.TransactionClient | PrismaClient;

const PLACEHOLDER_PLAN_LABELS = new Set([
  "",
  "monthly",
  "1 month",
  "1 month renewal",
  "new admission",
  "quarterly",
  "3 months",
  "half yearly",
  "half-yearly",
  "6 months",
  "yearly",
  "annual",
  "12 months",
]);

export const STARTER_GYM_PLANS = [
  {
    name: "Monthly",
    durationDays: 30,
    price: 1500,
    description: "Standard 30-day membership",
  },
  {
    name: "Quarterly",
    durationDays: 90,
    price: 4000,
    description: "3-month membership plan",
  },
  {
    name: "Yearly",
    durationDays: 365,
    price: 14000,
    description: "Annual membership plan",
  },
] as const;

export async function ensureGymStarterPlans(
  db: DbClient,
  gymId: string,
): Promise<Plan[]> {
  if (!gymId || typeof db.plan?.count !== "function" || typeof db.plan?.create !== "function") {
    return [];
  }

  const existingCount = await db.plan.count({ where: { gymId } });
  if (existingCount > 0) {
    return typeof db.plan.findMany === "function"
      ? db.plan.findMany({ where: { gymId, isActive: true }, orderBy: { durationDays: "asc" } })
      : [];
  }

  const created: Plan[] = [];
  for (const template of STARTER_GYM_PLANS) {
    const plan = await db.plan.create({
      data: {
        id: randomUUID(),
        gymId,
        name: template.name,
        durationDays: template.durationDays,
        price: template.price,
        description: template.description,
        isActive: true,
      },
    });
    created.push(plan);
  }
  return created;
}

export async function resolveOrCreateGymPlan(
  db: DbClient,
  params: {
    gymId: string;
    planId?: string | null;
    amount: number;
    duration?: string | null;
  },
): Promise<Plan> {
  const requestedId = (params.planId ?? "").trim();
  const safePrice =
    Number.isFinite(params.amount) && params.amount > 0 ? params.amount : 1500;
  const fallbackDays = params.duration
    ? getMembershipDuration(params.duration)
    : 30;
  const isLabelOnly =
    !requestedId || PLACEHOLDER_PLAN_LABELS.has(requestedId.toLowerCase());

  if (requestedId && typeof db.plan?.findFirst === "function") {
    const exact = await db.plan.findFirst({
      where: { id: requestedId, gymId: params.gymId },
    });
    if (exact) {
      return exact;
    }
  }

  if (typeof db.plan?.findMany === "function") {
    let gymPlans = await db.plan.findMany({
      where: { gymId: params.gymId, isActive: true },
      orderBy: [{ durationDays: "asc" }, { price: "asc" }],
    });

    if (gymPlans.length === 0) {
      gymPlans = await db.plan.findMany({
        where: { gymId: params.gymId },
        orderBy: [{ durationDays: "asc" }, { price: "asc" }],
      });
    }

    if (gymPlans.length > 0) {
      if (params.duration) {
        const byDuration = gymPlans.filter((p) => p.durationDays === fallbackDays);
        if (byDuration.length > 0) {
          const inferred = inferPlanFromAmount(
            safePrice,
            byDuration.map((p) => ({
              id: p.id,
              durationDays: p.durationDays,
              price: Number(p.price),
            })),
          );
          const matched = byDuration.find((p) => p.id === inferred.planId);
          if (matched) return matched;
        }
      }

      const inferred = inferPlanFromAmount(
        safePrice,
        gymPlans.map((p) => ({
          id: p.id,
          durationDays: p.durationDays,
          price: Number(p.price),
        })),
      );
      const matched = gymPlans.find((p) => p.id === inferred.planId);
      if (matched) return matched;
      return gymPlans[0]!;
    }
  }

  // Never create a hardcoded global ID like "monthly" (collides across tenants in multi-tenant DB).
  const autoName =
    params.duration && params.duration.trim()
      ? params.duration.trim()
      : fallbackDays === 90
        ? "Quarterly"
        : fallbackDays === 180
          ? "Half Yearly"
          : fallbackDays === 365
            ? "Yearly"
            : !isLabelOnly
              ? "Standard Plan"
              : "Monthly";

  if (typeof db.plan?.create !== "function") {
    return {
      id: requestedId || "monthly",
      gymId: params.gymId,
      serviceId: null,
      name: autoName,
      durationDays: fallbackDays,
      price: safePrice as unknown as Plan["price"],
      description: `Auto-created ${autoName.toLowerCase()} membership plan`,
      planType: "GYM",
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  }

  return db.plan.create({
    data: {
      id: randomUUID(),
      gymId: params.gymId,
      name: autoName,
      durationDays: fallbackDays,
      price: safePrice,
      description: `Auto-created ${autoName.toLowerCase()} membership plan`,
      isActive: true,
    },
  });
}
