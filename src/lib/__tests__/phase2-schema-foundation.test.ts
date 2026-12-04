import fs from "node:fs";
import path from "node:path";
import { Prisma } from "@prisma/client";
import {
  DEFAULT_RBAC_ROLE_PERMISSIONS,
  DEFAULT_SAAS_PLANS,
} from "../../../prisma/seed-gymos";

const ROOT = path.resolve(__dirname, "../../..");

describe("GymOS Phase 2 Database Foundation", () => {
  it("exposes all required Phase 2 models and fields in Prisma DMMF", () => {
    const models = Prisma.dmmf.datamodel.models;
    const byName = new Map(models.map((m) => [m.name, m]));

    const requiredModels = [
      "Account",
      "AccountMembership",
      "RbacRolePermission",
      "Gym",
      "User",
      "Member",
      "Plan",
      "Bill",
      "SaasPlan",
      "SaasSubscription",
      "SaasUpiPayment",
      "SupportTicket",
      "RateLimitBucket",
      "PasswordResetToken",
      "FcmDeviceToken",
      "StaffNotification",
    ];

    for (const name of requiredModels) {
      expect(byName.has(name)).toBe(true);
    }

    const accountFields = new Set(byName.get("Account")!.fields.map((f) => f.name));
    expect(accountFields).toEqual(
      expect.objectContaining({}),
    );
    for (const f of [
      "status",
      "trialStartedAt",
      "trialExpiresAt",
      "isDemo",
      "suspendedAt",
      "suspensionReason",
    ]) {
      expect(accountFields.has(f)).toBe(true);
    }

    const membershipFields = new Set(
      byName.get("AccountMembership")!.fields.map((f) => f.name),
    );
    expect(membershipFields.has("gymId")).toBe(true);

    const gymModel = byName.get("Gym")!;
    const gymFields = new Set(gymModel.fields.map((f) => f.name));
    for (const f of ["slug", "subdomain", "brandColor", "logoStorageKey", "isDemo"]) {
      expect(gymFields.has(f)).toBe(true);
    }
    expect(
      gymModel.uniqueIndexes.some(
        (u) => u.fields.includes("id") && u.fields.includes("accountId"),
      ),
    ).toBe(true);

    const userFields = new Set(byName.get("User")!.fields.map((f) => f.name));
    expect(userFields.has("isSuperAdmin")).toBe(true);
    expect(userFields.has("mustChangePassword")).toBe(true);

    const notifFields = new Set(
      byName.get("StaffNotification")!.fields.map((f) => f.name),
    );
    for (const f of ["accountId", "type", "pushStatus", "pushAttempts", "lastPushError"]) {
      expect(notifFields.has(f)).toBe(true);
    }
  });

  it("includes all required RBAC and SaaS enums", () => {
    const enums = new Map(
      Prisma.dmmf.datamodel.enums.map((e) => [
        e.name,
        e.values.map((v) => v.name),
      ]),
    );

    expect(enums.get("AccountMemberRole")).toEqual(
      expect.arrayContaining([
        "OWNER",
        "ADMIN",
        "MANAGER",
        "RECEPTIONIST",
        "TRAINER",
        "STAFF",
      ]),
    );
    expect(enums.get("TenantStatus")).toEqual([
      "TRIAL",
      "ACTIVE",
      "EXPIRED",
      "SUSPENDED",
    ]);
    expect(enums.get("SaasUpiPaymentStatus")).toEqual([
      "PENDING",
      "VERIFIED",
      "REJECTED",
    ]);
    expect(enums.get("PushDeliveryStatus")).toEqual([
      "PENDING",
      "SENT",
      "PARTIAL_FAILED",
      "FAILED",
      "SKIPPED",
    ]);
  });

  it("uses strictly additive migrations with DB-level trial, billing, and cross-tenant checks", () => {
    const migrations = [
      "prisma/migrations/20261126000100_gymos_tenancy_trials_rbac/migration.sql",
      "prisma/migrations/20261126000200_gymos_saas_billing_support/migration.sql",
      "prisma/migrations/20261126000300_gymos_security_recovery_notifications/migration.sql",
    ];

    const sqlTexts = migrations.map((rel) =>
      fs.readFileSync(path.join(ROOT, rel), "utf8"),
    );

    for (const sql of sqlTexts) {
      const statementsOnly = sql.replace(/--.*$/gm, "");
      expect(statementsOnly).not.toMatch(/\bDROP\s+TABLE\b/i);
      expect(statementsOnly).not.toMatch(/\bTRUNCATE\b/i);
      expect(statementsOnly).not.toMatch(/\bDELETE\s+FROM\b/i);
    }

    // M1 checks: existing accounts backfilled ACTIVE, 48h minimum trial constraint, composite FKs
    expect(sqlTexts[0]).toContain("DEFAULT 'ACTIVE'");
    expect(sqlTexts[0]).toContain("SET DEFAULT 'TRIAL'");
    expect(sqlTexts[0]).toContain("INTERVAL '48 hours'");
    expect(sqlTexts[0]).toContain('"trialStartedAt" IS NULL AND "trialExpiresAt" IS NULL');
    expect(sqlTexts[0]).toContain("trialExtendedById");
    expect(sqlTexts[0]).toContain(
      'FOREIGN KEY ("gymId", "accountId") REFERENCES "Gym"("id", "accountId")',
    );
    expect(sqlTexts[0]).toContain(
      'FOREIGN KEY ("memberId", "gymId") REFERENCES "Member"("id", "gymId")',
    );
    expect(sqlTexts[0]).toContain(
      'FOREIGN KEY ("planId", "gymId") REFERENCES "Plan"("id", "gymId")',
    );

    // M2 checks: screenshot upload alone cannot verify UPI payment or activate subscription
    expect(sqlTexts[1]).toContain("SaasUpiPayment_verified_requires_verifier");
    expect(sqlTexts[1]).toContain("SaasUpiPayment_rejected_requires_reason");
    expect(sqlTexts[1]).toContain("SaasSubscription_active_dates_check");

    // M3 checks: RateLimitBucket + strict composite FK pairing (prevents MATCH SIMPLE bypass)
    expect(sqlTexts[2]).toContain('CREATE TABLE IF NOT EXISTS "RateLimitBucket"');
    expect(sqlTexts[2]).toContain('"windowExpiresAt"');
    expect(sqlTexts[2]).toContain("PasswordResetToken_gym_requires_account_check");
    expect(sqlTexts[2]).toContain("FcmDeviceToken_gym_requires_account_check");
    expect(sqlTexts[2]).toContain("StaffNotification_gym_requires_account_check");
  });

  it("provides valid SaaS plan and RBAC seed defaults", () => {
    expect(DEFAULT_SAAS_PLANS.length).toBeGreaterThanOrEqual(6);
    expect(
      DEFAULT_SAAS_PLANS.every(
        (p) => p.priceInr > 0 && (p.billingCycleDays === 30 || p.billingCycleDays === 365),
      ),
    ).toBe(true);
    expect(DEFAULT_SAAS_PLANS.some((p) => p.billingCycleDays === 365)).toBe(true);

    const seededRoles = new Set(DEFAULT_RBAC_ROLE_PERMISSIONS.map((r) => r.role));
    expect(seededRoles).toEqual(
      new Set(["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST", "STAFF", "TRAINER"]),
    );
  });
});
