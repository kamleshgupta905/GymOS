import type { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "@/lib/prisma";
import {
  evaluateAccountEntitlement,
  type AccountEntitlementSnapshot,
} from "./entitlements";

export type OnboardingChecklistItem = {
  id:
    | "gym_profile"
    | "gym_logo"
    | "branches"
    | "membership_plans"
    | "trainers"
    | "members"
    | "payment_settings";
  label: string;
  completed: boolean;
  href: string;
  detail: string;
};

export type WorkspaceTrialAndChecklist = {
  entitlement: AccountEntitlementSnapshot;
  checklist: OnboardingChecklistItem[];
  completedCount: number;
  totalCount: number;
};

export async function getWorkspaceTrialAndChecklist(
  accountId: string,
  prismaClient: PrismaClient = defaultPrisma,
  opts?: { isSuperAdmin?: boolean },
): Promise<WorkspaceTrialAndChecklist | null> {
  const entitlement = await evaluateAccountEntitlement({
    accountId,
    isSuperAdmin: opts?.isSuperAdmin,
    prismaClient,
  });
  if (!entitlement) return null;

  const [gyms, planCount, trainerCount, memberCount, memberPaymentCount] =
    await Promise.all([
      prismaClient.gym.findMany({
        where: { accountId },
        select: {
          id: true,
          name: true,
          address: true,
          phone: true,
          email: true,
          logoUrl: true,
          gstin: true,
        },
      }),
      prismaClient.plan.count({
        where: { Gym: { accountId }, isActive: true },
      }),
      prismaClient.accountMembership.count({
        where: { accountId, role: "TRAINER", isActive: true },
      }),
      prismaClient.member.count({
        where: { Gym: { accountId }, deletedAt: null },
      }),
      prismaClient.payment.count({
        where: { Gym: { accountId } },
      }),
    ]);

  const primaryGym = gyms[0];
  const gymProfileCompleted = Boolean(
    primaryGym &&
      ((primaryGym.address && primaryGym.address.trim().length > 0) ||
        (primaryGym.phone && primaryGym.phone.trim().length > 0)),
  );
  const logoUploaded = gyms.some(
    (g) => typeof g.logoUrl === "string" && g.logoUrl.trim().length > 0,
  );
  const paymentConfigured =
    gyms.some(
      (g) => typeof g.gstin === "string" && g.gstin.trim().length > 0,
    ) || memberPaymentCount > 0;

  const checklist: OnboardingChecklistItem[] = [
    {
      id: "gym_profile",
      label: "Complete gym profile details",
      completed: gymProfileCompleted,
      href: "/dashboard/settings?tab=gym",
      detail: gymProfileCompleted
        ? "Address or contact number saved"
        : "Add branch address and phone",
    },
    {
      id: "gym_logo",
      label: "Upload private gym logo",
      completed: logoUploaded,
      href: "/dashboard/settings?tab=gym",
      detail: logoUploaded ? "Logo stored privately" : "Add your brand logo",
    },
    {
      id: "branches",
      label: "Review branches / locations",
      completed: gyms.length >= 1,
      href: "/dashboard/settings?tab=gym",
      detail: `${gyms.length} branch${gyms.length === 1 ? "" : "es"} active`,
    },
    {
      id: "membership_plans",
      label: "Configure membership plans",
      completed: planCount > 0,
      href: "/dashboard/settings?tab=plans",
      detail: `${planCount} active plan${planCount === 1 ? "" : "s"}`,
    },
    {
      id: "trainers",
      label: "Add gym trainers & staff",
      completed: trainerCount > 0,
      href: "/dashboard/trainers",
      detail: `${trainerCount} active trainer${trainerCount === 1 ? "" : "s"}`,
    },
    {
      id: "members",
      label: "Enroll your first member",
      completed: memberCount > 0,
      href: "/dashboard/members/new",
      detail: `${memberCount} member${memberCount === 1 ? "" : "s"} recorded`,
    },
    {
      id: "payment_settings",
      label: "Configure payment & GST settings",
      completed: paymentConfigured,
      href: "/dashboard/payments",
      detail: paymentConfigured ? "Ready for receipts" : "Set GSTIN or record first payment",
    },
  ];

  const completedCount = checklist.filter((item) => item.completed).length;

  return {
    entitlement,
    checklist,
    completedCount,
    totalCount: checklist.length,
  };
}
