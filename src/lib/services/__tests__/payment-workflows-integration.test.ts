/**
 * PAYMENT WORKFLOW INTEGRATION TESTS
 * 
 * End-to-end tests for complete admission and renewal workflows
 */

import { describe, test, expect, beforeAll, beforeEach, afterEach } from "@jest/globals";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { createAdmission } from "@/lib/services/admission.service";
import { createPayment } from "@/lib/services/payment.service";
import { PaymentMethod, MemberStatus } from "@prisma/client";
import { toDateOnlyIST, addDaysIST, todayIST } from "@/lib/date-only";
import { seedGymosCatalog } from "../../../../prisma/seed-gymos";
import { provisionOwnerAccountWithWorkspace } from "@/lib/auth/provision-owner";

type TestWorkspace = {
  accountId: string;
  gymId: string;
  userId: string;
  planId: string;
};

const createTestWorkspace = async (): Promise<TestWorkspace> => {
  const suffix = randomUUID().slice(0, 8);
  const provisioned = await provisionOwnerAccountWithWorkspace({
    email: `pay-wf-${suffix}@gymos.test`,
    name: "Payment Workflow Owner",
    password: "StrongPassword123!",
    gymName: `Payment Workflow Gym ${suffix}`,
    slug: `pay-wf-${suffix}`,
  });

  // Avoid "month"/"renewal"/"admission" substrings matched by payment.service invalidPlanIdPatterns
  const planId = `std-30d-${suffix}`;
  await prisma.plan.create({
    data: {
      id: planId,
      gymId: provisioned.gym.id,
      name: "Standard 30D",
      durationDays: 30,
      price: 800,
      planType: "GYM",
      isActive: true,
    },
  });

  return {
    accountId: provisioned.account.id,
    gymId: provisioned.gym.id,
    userId: provisioned.user.id,
    planId,
  };
};

describe("Payment Workflow Integration", () => {
  let workspace: TestWorkspace;

  beforeAll(async () => {
    await seedGymosCatalog(prisma);
  });

  beforeEach(async () => {
    workspace = await createTestWorkspace();
  });

  afterEach(async () => {
    if (!workspace) return;
    await prisma.membership.deleteMany({ where: { gymId: workspace.gymId } });
    await prisma.payment.deleteMany({ where: { gymId: workspace.gymId } });
    await prisma.member.deleteMany({ where: { gymId: workspace.gymId } });
    await prisma.plan.deleteMany({ where: { gymId: workspace.gymId } });
    await prisma.auditLog.deleteMany({
      where: { OR: [{ gymId: workspace.gymId }, { userId: workspace.userId }] },
    });
    await prisma.staffNotification.deleteMany({ where: { accountId: workspace.accountId } });
    await prisma.saasSubscription.deleteMany({ where: { accountId: workspace.accountId } });
    await prisma.accountMembership.deleteMany({ where: { accountId: workspace.accountId } });
    await prisma.gym.deleteMany({ where: { id: workspace.gymId } });
    await prisma.user.deleteMany({ where: { id: workspace.userId } });
    await prisma.account.deleteMany({ where: { id: workspace.accountId } });
  });

  describe("Complete Admission Flow", () => {
    test("creates member, payment, and membership in one transaction", async () => {
      const phone = `9${Math.random().toString().slice(2, 11)}`;

      const admission = await createAdmission({
        gymId: workspace.gymId,
        name: "New Member Test",
        phone,
        amount: 800,
        paymentMethod: PaymentMethod.UPI,
        paymentDate: new Date(),
        planId: workspace.planId,
        userId: workspace.userId,
      });

      // Verify member created
      expect(admission.member).toBeDefined();
      expect(admission.member.name).toBe("New Member Test");
      expect(admission.member.phone).toBe(phone);

      // Verify payment created
      expect(admission.payment).toBeDefined();
      expect(Number(admission.payment.amount)).toBe(800);
      expect(admission.payment.method).toBe(PaymentMethod.UPI);
      expect(admission.payment.status).toBe("COMPLETED");

      // Verify membership created
      expect(admission.membership).toBeDefined();
      expect(admission.membership).not.toBeNull();

      // Verify member status
      const member = await prisma.member.findUnique({
        where: { id: admission.member.id },
      });
      expect(member!.status).toBe(MemberStatus.ACTIVE);
      expect(member!.lastPaymentDate).toBeDefined();
      expect(member!.nextRenewalDate).toBeDefined();

      // Verify membership dates
      const membership = await prisma.membership.findFirst({
        where: { memberId: admission.member.id },
      });
      expect(membership).toBeDefined();
      expect(Number(membership!.amount)).toBe(Number(admission.payment.amount));
    });

    test("prevents duplicate phone number", async () => {
      const phone = `9${Math.random().toString().slice(2, 11)}`;

      // First admission
      await createAdmission({
        gymId: workspace.gymId,
        name: "First Member",
        phone,
        amount: 800,
        paymentMethod: PaymentMethod.UPI,
        paymentDate: new Date(),
        planId: workspace.planId,
        userId: workspace.userId,
      });

      // Second admission with same phone should fail
      await expect(
        createAdmission({
          gymId: workspace.gymId,
          name: "Second Member",
          phone,
          amount: 800,
          paymentMethod: PaymentMethod.UPI,
          paymentDate: new Date(),
          planId: workspace.planId,
          userId: workspace.userId,
        })
      ).rejects.toThrow(/already belongs to/);
    });

    test("infers plan from amount", async () => {
      const phone = `9${Math.random().toString().slice(2, 11)}`;

      const admission = await createAdmission({
        gymId: workspace.gymId,
        name: "Plan Inference Test",
        phone,
        amount: 799,
        paymentMethod: PaymentMethod.UPI,
        paymentDate: new Date(),
        userId: workspace.userId,
      });

      // Payment should have inferred plan
      expect(admission.payment.planId).toBe(workspace.planId);
      expect(admission.payment.planId).not.toBe("");
    });
  });

  describe("Complete Renewal Flow", () => {
    test("extends active membership correctly", async () => {
      const phone = `9${Math.random().toString().slice(2, 11)}`;
      const baseDay = addDaysIST(todayIST(), -10);

      // Create initial admission (ends ~19 days in future so membership is active today)
      const admission = await createAdmission({
        gymId: workspace.gymId,
        name: "Renewal Test Member",
        phone,
        amount: 800,
        paymentMethod: PaymentMethod.UPI,
        paymentDate: baseDay,
        planId: workspace.planId,
        userId: workspace.userId,
      });

      const memberId = admission.member.id;

      // Get initial membership
      const initialMembership = await prisma.membership.findFirst({
        where: { memberId },
        orderBy: { endDate: "desc" },
      });

      expect(initialMembership).toBeDefined();
      const initialEndDate = initialMembership!.endDate;

      // Make renewal payment while active (and > duplicate span after initial payment)
      const renewalDate = addDaysIST(baseDay, 5);
      const renewal = await createPayment({
        gymId: workspace.gymId,
        memberId,
        amount: 800,
        paymentMethod: PaymentMethod.UPI,
        paymentDate: renewalDate,
        planId: workspace.planId,
        userId: workspace.userId,
      });

      // Verify extension
      expect(renewal.membership).toBeDefined();
      expect(renewal.wasExtended).toBe(true);

      // New membership should start from day after initial end
      const expectedStartDate = addDaysIST(initialEndDate, 1);
      expect(renewal.membership!.startDate.toISOString()).toBe(
        expectedStartDate.toISOString()
      );
    });

    test("starts new period for expired membership", async () => {
      const phone = `9${Math.random().toString().slice(2, 11)}`;

      // Create member with expired membership
      const member = await prisma.member.create({
        data: {
          id: `MEM-TEST-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          gymId: workspace.gymId,
          name: "Expired Member",
          phone,
          status: MemberStatus.EXPIRED,
          joinDate: new Date("2026-03-01"),
        },
      });

      // Create expired membership
      await prisma.membership.create({
        data: {
          memberId: member.id,
          gymId: workspace.gymId,
          planId: workspace.planId,
          startDate: new Date("2026-03-01"),
          endDate: new Date("2026-03-31"),
          amount: 800,
        },
      });

      // Make payment after expiry
      const paymentDate = new Date("2026-04-10");
      const renewal = await createPayment({
        gymId: workspace.gymId,
        memberId: member.id,
        amount: 800,
        paymentMethod: PaymentMethod.UPI,
        paymentDate,
        planId: workspace.planId,
        userId: workspace.userId,
      });

      // Verify new period starts from payment date
      expect(renewal.membership).toBeDefined();
      expect(renewal.wasExtended).toBe(false);
      expect(renewal.membership!.startDate.toISOString()).toBe(
        toDateOnlyIST(paymentDate).toISOString()
      );

      // Verify member reactivated
      const updatedMember = await prisma.member.findUnique({
        where: { id: member.id },
      });
      expect(updatedMember!.status).toBe(MemberStatus.ACTIVE);
    });

    test("handles multiple rapid renewals", async () => {
      const phone = `9${Math.random().toString().slice(2, 11)}`;
      const baseDay = addDaysIST(todayIST(), -20);

      // Create initial admission (ends ~9 days in future so membership is active)
      const admission = await createAdmission({
        gymId: workspace.gymId,
        name: "Multiple Renewals Test",
        phone,
        amount: 800,
        paymentMethod: PaymentMethod.UPI,
        paymentDate: baseDay,
        planId: workspace.planId,
        userId: workspace.userId,
      });

      const memberId = admission.member.id;

      // Make 3 sequential renewals spaced outside duplicate-window days
      const renewal1 = await createPayment({
        gymId: workspace.gymId,
        memberId,
        amount: 800,
        paymentMethod: PaymentMethod.UPI,
        paymentDate: addDaysIST(baseDay, 5),
        planId: workspace.planId,
        userId: workspace.userId,
      });

      const renewal2 = await createPayment({
        gymId: workspace.gymId,
        memberId,
        amount: 800,
        paymentMethod: PaymentMethod.UPI,
        paymentDate: addDaysIST(baseDay, 10),
        planId: workspace.planId,
        userId: workspace.userId,
      });

      const renewal3 = await createPayment({
        gymId: workspace.gymId,
        memberId,
        amount: 800,
        paymentMethod: PaymentMethod.UPI,
        paymentDate: addDaysIST(baseDay, 15),
        planId: workspace.planId,
        userId: workspace.userId,
      });

      // All should extend sequentially
      expect(renewal1.wasExtended).toBe(true);
      expect(renewal2.wasExtended).toBe(true);
      expect(renewal3.wasExtended).toBe(true);

      // Verify all memberships created
      const memberships = await prisma.membership.findMany({
        where: { memberId },
        orderBy: { startDate: "asc" },
      });

      expect(memberships.length).toBeGreaterThanOrEqual(4); // Initial + 3 renewals

      // Each should start where previous ended
      for (let i = 1; i < memberships.length; i++) {
        const prev = memberships[i - 1];
        const curr = memberships[i];
        const expectedStart = addDaysIST(prev.endDate, 1);
        expect(curr.startDate.toISOString()).toBe(expectedStart.toISOString());
      }
    });
  });

  describe("Month/Year Field Integration", () => {
    test("populates month/year across admission and renewals", async () => {
      const phone = `9${Math.random().toString().slice(2, 11)}`;

      // Admission in March
      const admission = await createAdmission({
        gymId: workspace.gymId,
        name: "Month Year Test",
        phone,
        amount: 800,
        paymentMethod: PaymentMethod.UPI,
        paymentDate: new Date("2026-03-15"),
        planId: workspace.planId,
        userId: workspace.userId,
      });

      expect(admission.payment.month).toBe(3);
      expect(admission.payment.year).toBe(2026);

      // Renewal in April
      const renewal = await createPayment({
        gymId: workspace.gymId,
        memberId: admission.member.id,
        amount: 800,
        paymentMethod: PaymentMethod.UPI,
        paymentDate: new Date("2026-04-20"),
        planId: workspace.planId,
        userId: workspace.userId,
      });

      expect(renewal.payment.month).toBe(4);
      expect(renewal.payment.year).toBe(2026);

      // Verify all payments have month/year
      const allPayments = await prisma.payment.findMany({
        where: { memberId: admission.member.id },
      });

      for (const payment of allPayments) {
        expect(payment.month).toBeDefined();
        expect(payment.month).not.toBeNull();
        expect(payment.year).toBeDefined();
        expect(payment.year).not.toBeNull();
      }
    });
  });
});
