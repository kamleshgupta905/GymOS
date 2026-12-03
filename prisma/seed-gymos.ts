/**
 * GymOS Phase 2 Idempotent SaaS Catalog & RBAC Seed.
 * Run explicitly on local/staging after migrations: npx tsx prisma/seed-gymos.ts
 * Never modifies existing customer accounts, members, or gym payments.
 */
import { AccountMemberRole, PrismaClient } from "@prisma/client";

export const TRIAL_PASS_48H_SLUG = "trial-pass-48h" as const;
export const PREMIUM_UPGRADE_PLAN_SLUG = "pro-monthly" as const;

export const TRIAL_PASS_48H_PLAN = {
  slug: TRIAL_PASS_48H_SLUG,
  name: "48-Hour Trial Pass",
  description: "Retired trial pass; retained for historical billing records",
  priceInr: 1,
  billingCycleDays: 2,
  maxMembers: null,
  maxLocations: 5,
  sortOrder: 0,
  isActive: false,
  features: [
    "Full Pro features (48 hours)",
    "Up to 5 gym branches",
    "Unlimited members",
    "Instant YouPI-PG UPI activation",
  ],
} as const;

export const DEFAULT_SAAS_PLANS = [
  {
    slug: "starter-monthly",
    name: "Starter Monthly",
    description: "Single gym branch up to 150 active members",
    priceInr: 999,
    billingCycleDays: 30,
    maxMembers: 150,
    maxLocations: 1,
    sortOrder: 1,
    features: ["Members & Plans", "QR Attendance", "Bills & Receipts", "In-App & Android Push", "WhatsApp QR connection"],
  },
  {
    slug: "growth-monthly",
    name: "Growth Monthly",
    description: "Single gym branch up to 500 active members with trainer commissions",
    priceInr: 1999,
    billingCycleDays: 30,
    maxMembers: 500,
    maxLocations: 1,
    sortOrder: 2,
    features: ["Everything in Starter", "Trainer Commissions", "Workouts & Diets", "Analytics"],
  },
  {
    slug: "pro-monthly",
    name: "Pro Multi-Branch",
    description: "Up to 5 gym branches with unlimited members",
    priceInr: 3499,
    billingCycleDays: 30,
    maxMembers: null,
    maxLocations: 5,
    sortOrder: 3,
    features: ["Multi-Branch", "Unlimited Members", "Priority Support", "Full Audit Logs"],
  },
] as const;

export const TRIAL_PRO_48H_SLUG = "trial-pro-48h" as const;

export const INTERNAL_TRIAL_PLAN = {
  slug: TRIAL_PRO_48H_SLUG,
  name: "Pro Trial (48 Hours)",
  description: "Internal 48-hour Pro-feature trial plan (not displayed in public pricing catalog)",
  priceInr: 0,
  billingCycleDays: 2,
  maxMembers: null,
  maxLocations: 5,
  sortOrder: 0,
  isActive: false,
  features: ["Multi-Branch", "Unlimited Members", "Priority Support", "Full Audit Logs", "WhatsApp QR connection"],
} as const;

export const DEFAULT_RBAC_ROLE_PERMISSIONS: ReadonlyArray<{
  role: AccountMemberRole;
  permission: string;
  description: string;
}> = [
  // OWNER (full gym + SaaS subscription control)
  { role: "OWNER", permission: "gym:manage", description: "Manage gym settings, branding, and staff" },
  { role: "OWNER", permission: "saas_billing:manage", description: "Manage SaaS plans and UPI upgrades" },
  { role: "OWNER", permission: "members:write", description: "Create and edit members" },
  { role: "OWNER", permission: "payments:write", description: "Record member payments and bills" },
  { role: "OWNER", permission: "finances:write", description: "Manage expenses and salaries" },
  { role: "OWNER", permission: "workouts:write", description: "Assign workouts and diet plans" },
  // ADMIN / MANAGER (full gym operations, no SaaS ownership transfer)
  { role: "ADMIN", permission: "gym:manage", description: "Legacy admin role mapped to manager ops" },
  { role: "ADMIN", permission: "members:write", description: "Create and edit members" },
  { role: "ADMIN", permission: "payments:write", description: "Record member payments and bills" },
  { role: "ADMIN", permission: "finances:write", description: "Manage expenses and salaries" },
  { role: "MANAGER", permission: "gym:manage", description: "Manage gym operations and staff" },
  { role: "MANAGER", permission: "members:write", description: "Create and edit members" },
  { role: "MANAGER", permission: "payments:write", description: "Record member payments and bills" },
  { role: "MANAGER", permission: "finances:write", description: "Manage expenses and salaries" },
  { role: "MANAGER", permission: "workouts:write", description: "Assign workouts and diet plans" },
  // RECEPTIONIST / STAFF (front desk: members, attendance, renewals, payments)
  { role: "RECEPTIONIST", permission: "members:write", description: "Register and update members" },
  { role: "RECEPTIONIST", permission: "attendance:write", description: "Check-in members via QR/manual" },
  { role: "RECEPTIONIST", permission: "payments:write", description: "Collect member renewals and bills" },
  { role: "STAFF", permission: "members:read", description: "Legacy staff read access" },
  // TRAINER (assigned clients, workouts, diet plans, attendance view)
  { role: "TRAINER", permission: "members:read_assigned", description: "View assigned training clients" },
  { role: "TRAINER", permission: "workouts:write", description: "Manage workouts and diet plans" },
];

export async function seed48HourPassPlan(prisma: PrismaClient) {
  return prisma.saasPlan.upsert({
    where: { slug: TRIAL_PASS_48H_PLAN.slug },
    create: {
      slug: TRIAL_PASS_48H_PLAN.slug,
      name: TRIAL_PASS_48H_PLAN.name,
      description: TRIAL_PASS_48H_PLAN.description,
      priceInr: TRIAL_PASS_48H_PLAN.priceInr,
      billingCycleDays: TRIAL_PASS_48H_PLAN.billingCycleDays,
      maxMembers: TRIAL_PASS_48H_PLAN.maxMembers,
      maxLocations: TRIAL_PASS_48H_PLAN.maxLocations,
      sortOrder: TRIAL_PASS_48H_PLAN.sortOrder,
      features: [...TRIAL_PASS_48H_PLAN.features],
      isActive: false,
    },
    update: {
      name: TRIAL_PASS_48H_PLAN.name,
      description: TRIAL_PASS_48H_PLAN.description,
      priceInr: TRIAL_PASS_48H_PLAN.priceInr,
      billingCycleDays: TRIAL_PASS_48H_PLAN.billingCycleDays,
      maxMembers: TRIAL_PASS_48H_PLAN.maxMembers,
      maxLocations: TRIAL_PASS_48H_PLAN.maxLocations,
      sortOrder: TRIAL_PASS_48H_PLAN.sortOrder,
      features: [...TRIAL_PASS_48H_PLAN.features],
      isActive: false,
    },
  });
}

export async function seedGymosCatalog(prisma: PrismaClient) {
  for (const plan of DEFAULT_SAAS_PLANS) {
    await prisma.saasPlan.upsert({
      where: { slug: plan.slug },
      create: {
        slug: plan.slug,
        name: plan.name,
        description: plan.description,
        priceInr: plan.priceInr,
        billingCycleDays: plan.billingCycleDays,
        maxMembers: plan.maxMembers,
        maxLocations: plan.maxLocations,
        sortOrder: plan.sortOrder,
        features: [...plan.features],
        isActive: true,
      },
      update: {
        name: plan.name,
        description: plan.description,
        priceInr: plan.priceInr,
        billingCycleDays: plan.billingCycleDays,
        maxMembers: plan.maxMembers,
        maxLocations: plan.maxLocations,
        sortOrder: plan.sortOrder,
        features: [...plan.features],
      },
    });
  }

  await prisma.saasPlan.upsert({
    where: { slug: INTERNAL_TRIAL_PLAN.slug },
    create: {
      slug: INTERNAL_TRIAL_PLAN.slug,
      name: INTERNAL_TRIAL_PLAN.name,
      description: INTERNAL_TRIAL_PLAN.description,
      priceInr: INTERNAL_TRIAL_PLAN.priceInr,
      billingCycleDays: INTERNAL_TRIAL_PLAN.billingCycleDays,
      maxMembers: INTERNAL_TRIAL_PLAN.maxMembers,
      maxLocations: INTERNAL_TRIAL_PLAN.maxLocations,
      sortOrder: INTERNAL_TRIAL_PLAN.sortOrder,
      features: [...INTERNAL_TRIAL_PLAN.features],
      isActive: false,
    },
    update: {
      name: INTERNAL_TRIAL_PLAN.name,
      description: INTERNAL_TRIAL_PLAN.description,
      priceInr: INTERNAL_TRIAL_PLAN.priceInr,
      billingCycleDays: INTERNAL_TRIAL_PLAN.billingCycleDays,
      maxMembers: INTERNAL_TRIAL_PLAN.maxMembers,
      maxLocations: INTERNAL_TRIAL_PLAN.maxLocations,
      sortOrder: INTERNAL_TRIAL_PLAN.sortOrder,
      features: [...INTERNAL_TRIAL_PLAN.features],
      isActive: false,
    },
  });

  for (const entry of DEFAULT_RBAC_ROLE_PERMISSIONS) {
    await prisma.rbacRolePermission.upsert({
      where: {
        role_permission: {
          role: entry.role,
          permission: entry.permission,
        },
      },
      create: entry,
      update: { description: entry.description },
    });
  }
}

if (require.main === module) {
  const prisma = new PrismaClient();
  seedGymosCatalog(prisma)
    .then(() => seed48HourPassPlan(prisma))
    .then(() => {
      console.log(
        `Seeded ${DEFAULT_SAAS_PLANS.length} SaaS plans and ${DEFAULT_RBAC_ROLE_PERMISSIONS.length} RBAC permissions.`,
      );
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
