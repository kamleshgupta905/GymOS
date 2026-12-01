import { isPublicDemoEnabled } from "@/lib/security/feature-gates";
import { randomUUID } from "node:crypto";
import { revalidateTag } from "next/cache";
import {
  AttendanceMethod,
  BillStatus,
  ExpenseCategory,
  ExpenseStatus,
  ExpenseType,
  FollowUpMethod,
  FollowUpStatus,
  Gender,
  InvoiceTransactionType,
  LeadSource,
  LeadStatus,
  MemberAcquisitionSource,
  MemberFitnessGoal,
  MemberStatus,
  MembershipLifecycleStatus,
  OrderLineStatus,
  PaymentMethod,
  PaymentSource,
  PaymentStatus,
  PlanType,
  ProductCategory,
  ProgramType,
  type PrismaClient,
} from "@prisma/client";
import { prisma as defaultPrisma } from "@/lib/prisma";

export const SAMPLE_MANIFEST_KEY = "workspace_sample_manifest";

export type WorkspaceSampleIds = {
  memberIds: string[];
  membershipIds: string[];
  paymentIds: string[];
  billIds: string[];
  invoiceTransactionIds: string[];
  leadIds: string[];
  leadFollowUpIds: string[];
  attendanceIds: string[];
  expenseIds: string[];
  salaryIds: string[];
  productIds: string[];
  orderLineIds: string[];
  supplementInvoiceIds: string[];
  workoutIds: string[];
  starterPlanIds: string[];
};

export type WorkspaceSampleManifest = {
  active: boolean;
  version: 1;
  seededAt: string;
  clearedAt: string | null;
  ids: WorkspaceSampleIds;
};

export type ClearSampleOptions = {
  excludeMemberId?: string;
  excludeProductId?: string;
  prismaClient?: PrismaClient;
};

function emptyIds(): WorkspaceSampleIds {
  return {
    memberIds: [],
    membershipIds: [],
    paymentIds: [],
    billIds: [],
    invoiceTransactionIds: [],
    leadIds: [],
    leadFollowUpIds: [],
    attendanceIds: [],
    expenseIds: [],
    salaryIds: [],
    productIds: [],
    orderLineIds: [],
    supplementInvoiceIds: [],
    workoutIds: [],
    starterPlanIds: [],
  };
}

export function parseSampleManifest(raw: string | null | undefined): WorkspaceSampleManifest | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<WorkspaceSampleManifest>;
    if (typeof parsed !== "object" || !parsed || typeof parsed.active !== "boolean") {
      return null;
    }
    const ids = parsed.ids ?? emptyIds();
    return {
      active: parsed.active,
      version: 1,
      seededAt: typeof parsed.seededAt === "string" ? parsed.seededAt : new Date().toISOString(),
      clearedAt: typeof parsed.clearedAt === "string" ? parsed.clearedAt : null,
      ids: {
        memberIds: Array.isArray(ids.memberIds) ? ids.memberIds : [],
        membershipIds: Array.isArray(ids.membershipIds) ? ids.membershipIds : [],
        paymentIds: Array.isArray(ids.paymentIds) ? ids.paymentIds : [],
        billIds: Array.isArray(ids.billIds) ? ids.billIds : [],
        invoiceTransactionIds: Array.isArray(ids.invoiceTransactionIds)
          ? ids.invoiceTransactionIds
          : [],
        leadIds: Array.isArray(ids.leadIds) ? ids.leadIds : [],
        leadFollowUpIds: Array.isArray(ids.leadFollowUpIds) ? ids.leadFollowUpIds : [],
        attendanceIds: Array.isArray(ids.attendanceIds) ? ids.attendanceIds : [],
        expenseIds: Array.isArray(ids.expenseIds) ? ids.expenseIds : [],
        salaryIds: Array.isArray(ids.salaryIds) ? ids.salaryIds : [],
        productIds: Array.isArray(ids.productIds) ? ids.productIds : [],
        orderLineIds: Array.isArray(ids.orderLineIds) ? ids.orderLineIds : [],
        supplementInvoiceIds: Array.isArray(ids.supplementInvoiceIds)
          ? ids.supplementInvoiceIds
          : [],
        workoutIds: Array.isArray(ids.workoutIds) ? ids.workoutIds : [],
        starterPlanIds: Array.isArray(ids.starterPlanIds) ? ids.starterPlanIds : [],
      },
    };
  } catch {
    return null;
  }
}

function daysFromToday(offsetDays: number): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return d;
}

function safeRevalidateDashboardTags(gymId: string) {
  try {
    revalidateTag("dashboard", "max");
    revalidateTag(`dashboard-gym-${gymId}`, "max");
  } catch {
    // Expected when invoked outside a Next.js request context (e.g. Jest unit tests)
  }
}

export async function getWorkspaceSampleStatus(
  gymId: string,
  prismaClient: PrismaClient = defaultPrisma,
): Promise<{ active: boolean; seededAt: string | null }> {
  if (!gymId || typeof prismaClient.setting?.findUnique !== "function") {
    return { active: false, seededAt: null };
  }
  const setting = await prismaClient.setting.findUnique({
    where: { gymId_key: { gymId, key: SAMPLE_MANIFEST_KEY } },
    select: { value: true },
  });
  const manifest = parseSampleManifest(setting?.value);
  return {
    active: manifest?.active ?? false,
    seededAt: manifest?.seededAt ?? null,
  };
}

export async function isWorkspaceSampleDataActive(
  gymId: string,
  prismaClient: PrismaClient = defaultPrisma,
): Promise<boolean> {
  const status = await getWorkspaceSampleStatus(gymId, prismaClient);
  return status.active;
}

/**
 * Seeds realistic default sample data across all dashboard modules when a gym is
 * completely empty and has never had sample data initialized/cleared before.
 */
export async function ensureWorkspaceSampleDataIfEmpty(
  gymId: string,
  preferredUserId?: string | null,
  prismaClient: PrismaClient = defaultPrisma,
): Promise<boolean> {
  // Sample writes are only allowed in an explicitly enabled non-production demo.
  if (!isPublicDemoEnabled()) return false;
  if (
    !gymId ||
    typeof prismaClient.setting?.findUnique !== "function" ||
    typeof prismaClient.$transaction !== "function"
  ) {
    return false;
  }

  const existingManifestRow = await prismaClient.setting.findUnique({
    where: { gymId_key: { gymId, key: SAMPLE_MANIFEST_KEY } },
    select: { value: true },
  });
  if (existingManifestRow) {
    return parseSampleManifest(existingManifestRow.value)?.active ?? false;
  }

  const [memberCount, paymentCount, leadCount, expenseCount, salaryCount] =
    await Promise.all([
      prismaClient.member.count({ where: { gymId } }),
      prismaClient.payment.count({ where: { gymId } }),
      prismaClient.lead.count({ where: { gymId } }),
      prismaClient.expense.count({ where: { gymId } }),
      prismaClient.salary.count({ where: { gymId } }),
    ]);

  const nowIso = new Date().toISOString();

  // Never overwrite a gym that already has real operational data.
  if (memberCount + paymentCount + leadCount + expenseCount + salaryCount > 0) {
    await prismaClient.setting
      .create({
        data: {
          gymId,
          key: SAMPLE_MANIFEST_KEY,
          value: JSON.stringify({
            active: false,
            version: 1,
            seededAt: nowIso,
            clearedAt: nowIso,
            ids: emptyIds(),
          } satisfies WorkspaceSampleManifest),
          description: "Tracks auto-clearable default sample workspace data",
        },
      })
      .catch(() => null);
    return false;
  }

  let actorUserId = preferredUserId ?? null;
  if (!actorUserId) {
    const gym = await prismaClient.gym.findUnique({
      where: { id: gymId },
      select: { accountId: true },
    });
    if (gym?.accountId) {
      const membership = await prismaClient.accountMembership.findFirst({
        where: { accountId: gym.accountId, isActive: true },
        select: { userId: true },
        orderBy: { createdAt: "asc" },
      });
      actorUserId = membership?.userId ?? null;
    }
  }
  if (!actorUserId) {
    return false;
  }

  try {
    await prismaClient.$transaction(async (tx) => {
      // Claim seed lock first via Setting unique (gymId, key) so parallel RSC renders cannot double-seed.
      await tx.setting.create({
        data: {
          gymId,
          key: SAMPLE_MANIFEST_KEY,
          value: JSON.stringify({
            active: true,
            version: 1,
            seededAt: nowIso,
            clearedAt: null,
            ids: emptyIds(),
          } satisfies WorkspaceSampleManifest),
          description: "Tracks auto-clearable default sample workspace data",
        },
      });

      const ids = emptyIds();

      // 1. Starter Plans (kept even after sample data clears so admissions remain smooth)
      const existingPlans = await tx.plan.findMany({
        where: { gymId, isActive: true },
        orderBy: { durationDays: "asc" },
      });

      let planMonthly = existingPlans.find((p) => p.durationDays === 30 && p.planType === "GYM");
      let planQuarterly = existingPlans.find((p) => p.durationDays === 90);
      let planHalfYearly = existingPlans.find((p) => p.durationDays === 180);
      let planYearly = existingPlans.find((p) => p.durationDays === 365);
      let planPt = existingPlans.find((p) => p.planType === "PT");

      if (existingPlans.length === 0) {
        const starterSpecs = [
          { name: "Monthly", durationDays: 30, price: 1000, planType: PlanType.GYM },
          { name: "Quarterly", durationDays: 90, price: 2700, planType: PlanType.GYM },
          { name: "Half-Yearly", durationDays: 180, price: 5000, planType: PlanType.GYM },
          { name: "Yearly", durationDays: 365, price: 9000, planType: PlanType.GYM },
          {
            name: "Personal Training (Monthly)",
            durationDays: 30,
            price: 3000,
            planType: PlanType.PT,
          },
        ];
        const createdPlans = [];
        for (const spec of starterSpecs) {
          const created = await tx.plan.create({
            data: {
              id: randomUUID(),
              gymId,
              name: spec.name,
              durationDays: spec.durationDays,
              price: spec.price,
              planType: spec.planType,
              isActive: true,
            },
          });
          ids.starterPlanIds.push(created.id);
          createdPlans.push(created);
        }
        [planMonthly, planQuarterly, planHalfYearly, planYearly, planPt] = createdPlans;
      }

      const monthlyPlan = planMonthly ?? planQuarterly ?? existingPlans[0]!;
      const quarterlyPlan = planQuarterly ?? monthlyPlan;
      const halfYearlyPlan = planHalfYearly ?? quarterlyPlan;
      const yearlyPlan = planYearly ?? halfYearlyPlan;
      const ptPlan = planPt ?? monthlyPlan;

      // 2. Sample Members across Active / Due Today / Expiring Soon / Overdue states
      const today = daysFromToday(0);
      const memberSpecs = [
        {
          externalCode: "SMP-101",
          name: "Aarav Sharma",
          phone: "9800011001",
          gender: Gender.MALE,
          status: MemberStatus.ACTIVE,
          goal: MemberFitnessGoal.FITNESS,
          source: MemberAcquisitionSource.WALK_IN,
          joinOffset: -30,
          startOffset: -30,
          endOffset: 0,
          plan: monthlyPlan,
          amount: 1000,
          method: PaymentMethod.UPI,
          payOffset: -30,
          lifecycleStatus: MembershipLifecycleStatus.EXPIRING,
        },
        {
          externalCode: "SMP-102",
          name: "Priya Verma",
          phone: "9800011002",
          gender: Gender.FEMALE,
          status: MemberStatus.ACTIVE,
          goal: MemberFitnessGoal.FAT_LOSS,
          source: MemberAcquisitionSource.REFERRAL,
          joinOffset: -88,
          startOffset: -88,
          endOffset: 2,
          plan: quarterlyPlan,
          amount: 2700,
          method: PaymentMethod.UPI,
          payOffset: 0,
          lifecycleStatus: MembershipLifecycleStatus.EXPIRING,
        },
        {
          externalCode: "SMP-103",
          name: "Rohan Kulkarni",
          phone: "9800011003",
          gender: Gender.MALE,
          status: MemberStatus.ACTIVE,
          goal: MemberFitnessGoal.BODYBUILDING,
          source: MemberAcquisitionSource.WORD_OF_MOUTH,
          joinOffset: -175,
          startOffset: -175,
          endOffset: 5,
          plan: halfYearlyPlan,
          amount: 5000,
          method: PaymentMethod.CARD,
          payOffset: -20,
          lifecycleStatus: MembershipLifecycleStatus.EXPIRING,
        },
        {
          externalCode: "SMP-104",
          name: "Ananya Iyer",
          phone: "9800011004",
          gender: Gender.FEMALE,
          status: MemberStatus.ACTIVE,
          goal: MemberFitnessGoal.FITNESS,
          source: MemberAcquisitionSource.PROMOTIONS,
          joinOffset: -120,
          startOffset: -120,
          endOffset: 245,
          plan: yearlyPlan,
          amount: 9000,
          method: PaymentMethod.BANK_TRANSFER,
          payOffset: -12,
          lifecycleStatus: MembershipLifecycleStatus.ONGOING,
        },
        {
          externalCode: "SMP-105",
          name: "Vikram Singh",
          phone: "9800011005",
          gender: Gender.MALE,
          status: MemberStatus.ACTIVE,
          goal: MemberFitnessGoal.BODYBUILDING,
          source: MemberAcquisitionSource.WALK_IN,
          joinOffset: -10,
          startOffset: -10,
          endOffset: 20,
          plan: ptPlan,
          amount: 3000,
          method: PaymentMethod.UPI,
          payOffset: -10,
          lifecycleStatus: MembershipLifecycleStatus.ONGOING,
        },
        {
          externalCode: "SMP-106",
          name: "Neha Kapoor",
          phone: "9800011006",
          gender: Gender.FEMALE,
          status: MemberStatus.ACTIVE,
          goal: MemberFitnessGoal.FAT_LOSS,
          source: MemberAcquisitionSource.REFERRAL,
          joinOffset: 0,
          startOffset: 0,
          endOffset: 30,
          plan: monthlyPlan,
          amount: 1000,
          method: PaymentMethod.CASH,
          payOffset: 0,
          lifecycleStatus: MembershipLifecycleStatus.ONGOING,
        },
        {
          externalCode: "SMP-107",
          name: "Karan Malhotra",
          phone: "9800011007",
          gender: Gender.MALE,
          status: MemberStatus.EXPIRED,
          goal: MemberFitnessGoal.WEIGHT_GAIN,
          source: MemberAcquisitionSource.WALK_IN,
          joinOffset: -34,
          startOffset: -34,
          endOffset: -4,
          plan: monthlyPlan,
          amount: 1000,
          method: PaymentMethod.CASH,
          payOffset: -34,
          lifecycleStatus: MembershipLifecycleStatus.EXPIRED,
        },
        {
          externalCode: "SMP-108",
          name: "Simran Kaur",
          phone: "9800011008",
          gender: Gender.FEMALE,
          status: MemberStatus.EXPIRED,
          goal: MemberFitnessGoal.FITNESS,
          source: MemberAcquisitionSource.OTHER,
          joinOffset: -101,
          startOffset: -101,
          endOffset: -11,
          plan: quarterlyPlan,
          amount: 2700,
          method: PaymentMethod.UPI,
          payOffset: -101,
          lifecycleStatus: MembershipLifecycleStatus.EXPIRED,
        },
      ];

      const createdMembers: Array<{ id: string; name: string; status: MemberStatus }> = [];

      for (let i = 0; i < memberSpecs.length; i++) {
        const spec = memberSpecs[i]!;
        const memberId = `smp_${randomUUID().replace(/-/g, "").slice(0, 14)}`;
        const joinDate = daysFromToday(spec.joinOffset);
        const startDate = daysFromToday(spec.startOffset);
        const endDate = daysFromToday(spec.endOffset);
        const payDate = daysFromToday(spec.payOffset);

        const member = await tx.member.create({
          data: {
            id: memberId,
            gymId,
            externalCode: spec.externalCode,
            name: spec.name,
            phone: spec.phone,
            gender: spec.gender,
            status: spec.status,
            goal: spec.goal,
            source: spec.source,
            joinDate,
            nextRenewalDate: endDate,
            lastPaymentDate: payDate,
            createdById: actorUserId,
          },
        });
        ids.memberIds.push(member.id);
        createdMembers.push({ id: member.id, name: member.name, status: member.status });

        const membership = await tx.membership.create({
          data: {
            gymId,
            memberId: member.id,
            planId: spec.plan.id,
            startDate,
            endDate,
            amount: spec.amount,
            lifecycleStatus: spec.lifecycleStatus,
          },
        });
        ids.membershipIds.push(membership.id);

        const payment = await tx.payment.create({
          data: {
            gymId,
            memberId: member.id,
            amount: spec.amount,
            method: spec.method,
            status: PaymentStatus.COMPLETED,
            reference: spec.method === PaymentMethod.UPI ? `UPI-DEMO-${1001 + i}` : null,
            notes: `Sample ${spec.plan.name} payment`,
            receivedById: actorUserId,
            receivedAt: payDate,
            paymentDate: payDate,
            planId: spec.plan.id,
            month: payDate.getMonth() + 1,
            year: payDate.getFullYear(),
            source: PaymentSource.MANUAL,
          },
        });
        ids.paymentIds.push(payment.id);

        // Create sample receipt bills for the first 3 members
        if (i < 3) {
          const billNumber = `SMP-${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, "0")}-${String(i + 1).padStart(3, "0")}`;
          const monthLabel = payDate.toLocaleDateString("en-IN", {
            month: "short",
            year: "numeric",
          });
          const bill = await tx.bill.create({
            data: {
              gymId,
              memberId: member.id,
              billNumber,
              programType: ProgramType.MAINTENANCE,
              amount: spec.amount,
              subscriptionFee: spec.amount,
              tax: 0,
              discountAmount: 0,
              paidAmount: spec.amount,
              dueAmount: 0,
              status: BillStatus.PAID,
              paymentMethod: spec.method,
              month: monthLabel,
              validFrom: startDate,
              validTo: endDate,
              nextPaymentDate: endDate,
              workoutPlan: JSON.stringify(["Warmup 10 min", "Strength 35 min", "Cardio 15 min"]),
              membershipId: membership.id,
              generatedById: actorUserId,
            },
          });
          ids.billIds.push(bill.id);

          const txn = await tx.invoiceTransaction.create({
            data: {
              gymId,
              billId: bill.id,
              paymentId: payment.id,
              type: InvoiceTransactionType.PAYMENT,
              amount: spec.amount,
              occurredAt: payDate,
              paymentMethod: spec.method,
              createdById: actorUserId,
            },
          });
          ids.invoiceTransactionIds.push(txn.id);
        }
      }

      // 3. Sample Leads & Follow-ups
      const leadSpecs = [
        {
          name: "Kabir Mehta",
          phone: "9811122001",
          source: LeadSource.INSTAGRAM,
          status: LeadStatus.NEW,
          notes: "Interested in 3-month transformation package",
          followUpOffset: 0,
        },
        {
          name: "Sneha Joshi",
          phone: "9811122002",
          source: LeadSource.WALK_IN,
          status: LeadStatus.CONTACTED,
          notes: "Asked for morning female batch timings",
          followUpOffset: 0,
        },
        {
          name: "Arjun Nair",
          phone: "9811122003",
          source: LeadSource.REFERRAL,
          status: LeadStatus.TRIAL_SCHEDULED,
          notes: "Trial scheduled for 6:30 PM",
          followUpOffset: 1,
        },
        {
          name: "Meera Patel",
          phone: "9811122004",
          source: LeadSource.WHATSAPP,
          status: LeadStatus.TRIAL_DONE,
          notes: "Completed PT assessment, ready to join Yearly plan",
          followUpOffset: 0,
        },
      ];

      for (const spec of leadSpecs) {
        const followUpAt = daysFromToday(spec.followUpOffset);
        const lead = await tx.lead.create({
          data: {
            gymId,
            name: spec.name,
            phone: spec.phone,
            source: spec.source,
            status: spec.status,
            notes: spec.notes,
            followUpAt,
            assignedToId: actorUserId,
          },
        });
        ids.leadIds.push(lead.id);

        const followUp = await tx.leadFollowUp.create({
          data: {
            gymId,
            leadId: lead.id,
            userId: actorUserId,
            method: FollowUpMethod.CALL,
            scheduleDate: followUpAt,
            outcome: spec.notes,
            status: FollowUpStatus.PENDING,
          },
        });
        ids.leadFollowUpIds.push(followUp.id);
      }

      // 4. Sample Check-ins / Attendance (active members)
      const activeSampleMembers = createdMembers.filter((m) => m.status === MemberStatus.ACTIVE);
      for (let i = 0; i < Math.min(4, activeSampleMembers.length); i++) {
        const checkIn = new Date();
        checkIn.setHours(7 + i, 15, 0, 0);
        const attendance = await tx.attendance.create({
          data: {
            gymId,
            memberId: activeSampleMembers[i]!.id,
            checkIn,
            method: i % 2 === 0 ? AttendanceMethod.QR_CODE : AttendanceMethod.MANUAL,
          },
        });
        ids.attendanceIds.push(attendance.id);
      }

      // 5. Sample Expenses & Salary
      const expenseSpecs = [
        {
          description: "Monthly Gym Floor Rent",
          category: ExpenseCategory.RENT,
          type: ExpenseType.RECURRING,
          amount: 25000,
          offset: -15,
          method: PaymentMethod.BANK_TRANSFER,
          vendor: "Shree Commercial Complex",
        },
        {
          description: "Electricity & AC Power Bill",
          category: ExpenseCategory.UTILITIES,
          type: ExpenseType.RECURRING,
          amount: 5400,
          offset: -8,
          method: PaymentMethod.UPI,
          vendor: "State Power Grid",
        },
        {
          description: "Dumbbell Rack & Cable Maintenance",
          category: ExpenseCategory.MAINTENANCE,
          type: ExpenseType.ONE_TIME,
          amount: 2800,
          offset: -3,
          method: PaymentMethod.CASH,
          vendor: "FitEquip Services",
        },
      ];

      for (const spec of expenseSpecs) {
        const paymentDate = daysFromToday(spec.offset);
        const expense = await tx.expense.create({
          data: {
            gymId,
            description: spec.description,
            category: spec.category,
            type: spec.type,
            amount: spec.amount,
            paymentDate,
            method: spec.method,
            vendor: spec.vendor,
            status: ExpenseStatus.PAID,
            paidAt: paymentDate,
            recordedById: actorUserId,
          },
        });
        ids.expenseIds.push(expense.id);
      }

      const salaryDate = daysFromToday(-5);
      const salary = await tx.salary.create({
        data: {
          gymId,
          employeeId: actorUserId,
          amount: 15000,
          paymentDate: salaryDate,
          month: salaryDate.getMonth() + 1,
          year: salaryDate.getFullYear(),
          method: PaymentMethod.BANK_TRANSFER,
          notes: "Sample monthly staff payout",
          paidById: actorUserId,
        },
      });
      ids.salaryIds.push(salary.id);

      // 6. Sample Supplement Products & Pending Order Lines
      const productSpecs = [
        { name: "Whey Protein Isolate 2kg", priceInr: 4299 },
        { name: "Creatine Monohydrate 250g", priceInr: 899 },
        { name: "Pre-Workout Energy 300g", priceInr: 1499 },
      ];
      for (let i = 0; i < productSpecs.length; i++) {
        const spec = productSpecs[i]!;
        const product = await tx.product.create({
          data: {
            gymId,
            name: spec.name,
            category: ProductCategory.SUPPLEMENT,
            priceInr: spec.priceInr,
            hsnCode: "21069099",
            gstRatePercent: 18,
            priceIncludesGst: true,
            isActive: true,
          },
        });
        ids.productIds.push(product.id);

        if (i < 2 && activeSampleMembers[i]) {
          const orderLine = await tx.orderLine.create({
            data: {
              gymId,
              memberId: activeSampleMembers[i]!.id,
              productId: product.id,
              quantity: 1,
              unitPriceInr: spec.priceInr,
              status: OrderLineStatus.PENDING,
              notes: "Sample counter order",
            },
          });
          ids.orderLineIds.push(orderLine.id);
        }
      }

      // 7. Sample Workout Programs
      if (activeSampleMembers[0]) {
        const w1 = await tx.workout.create({
          data: {
            gymId,
            memberId: activeSampleMembers[0].id,
            name: "Push Day — Chest, Shoulders & Triceps",
            description: "Sample hypertrophy template for intermediate lifters",
            date: today,
            duration: 55,
            caloriesBurned: 420,
            WorkoutExercise: {
              create: [
                { exerciseName: "Incline Dumbbell Press", sets: 4, reps: 10, weight: 20, restTime: 90 },
                { exerciseName: "Overhead Shoulder Press", sets: 3, reps: 12, weight: 15, restTime: 75 },
                { exerciseName: "Cable Tricep Pushdown", sets: 3, reps: 15, weight: 25, restTime: 60 },
              ],
            },
          },
        });
        ids.workoutIds.push(w1.id);
      }

      if (activeSampleMembers[1]) {
        const w2 = await tx.workout.create({
          data: {
            gymId,
            memberId: activeSampleMembers[1].id,
            name: "Full Body Fat Loss Circuit",
            description: "Sample metabolic conditioning circuit",
            date: today,
            duration: 45,
            caloriesBurned: 480,
            WorkoutExercise: {
              create: [
                { exerciseName: "Goblet Squats", sets: 4, reps: 15, weight: 12, restTime: 60 },
                { exerciseName: "Kettlebell Swings", sets: 4, reps: 20, weight: 16, restTime: 45 },
                { exerciseName: "Treadmill HIIT Sprints", sets: 5, reps: 1, restTime: 60 },
              ],
            },
          },
        });
        ids.workoutIds.push(w2.id);
      }

      await tx.setting.update({
        where: { gymId_key: { gymId, key: SAMPLE_MANIFEST_KEY } },
        data: {
          value: JSON.stringify({
            active: true,
            version: 1,
            seededAt: nowIso,
            clearedAt: null,
            ids,
          } satisfies WorkspaceSampleManifest),
        },
      });
    });

    return true;
  } catch (error) {
    // Expected race when concurrent RSC renders hit empty workspace simultaneously.
    const settingAfter = await prismaClient.setting
      .findUnique({
        where: { gymId_key: { gymId, key: SAMPLE_MANIFEST_KEY } },
        select: { value: true },
      })
      .catch(() => null);
    if (settingAfter) {
      return parseSampleManifest(settingAfter.value)?.active ?? false;
    }
    throw error;
  }
}

/**
 * Automatically clears all seeded sample data once the owner enters their first
 * real operational record (member, payment, lead, expense, salary, bill, etc.).
 * Preserves starter membership Plans so admitting members remains seamless.
 */
export async function clearWorkspaceSampleDataIfActive(
  gymId: string,
  options: ClearSampleOptions = {},
): Promise<boolean> {
  if (!isPublicDemoEnabled()) return false;
  const db = options.prismaClient ?? defaultPrisma;
  if (
    !gymId ||
    typeof db.setting?.findUnique !== "function" ||
    typeof db.$transaction !== "function"
  ) {
    return false;
  }

  const settingRow = await db.setting.findUnique({
    where: { gymId_key: { gymId, key: SAMPLE_MANIFEST_KEY } },
    select: { value: true },
  });
  const manifest = parseSampleManifest(settingRow?.value);
  if (!manifest || !manifest.active) {
    return false;
  }

  const ids = manifest.ids;
  const keepMemberId = options.excludeMemberId;
  const keepProductId = options.excludeProductId;

  const memberIdsToDelete = keepMemberId
    ? ids.memberIds.filter((id) => id !== keepMemberId)
    : ids.memberIds;
  const productIdsToDelete = keepProductId
    ? ids.productIds.filter((id) => id !== keepProductId)
    : ids.productIds;
  const clearedAt = new Date().toISOString();

  await db.$transaction(async (tx) => {
    if (ids.workoutIds.length > 0) {
      await tx.workout.deleteMany({
        where: {
          gymId,
          id: { in: ids.workoutIds },
          ...(keepMemberId ? { memberId: { not: keepMemberId } } : {}),
        },
      });
    }
    if (ids.attendanceIds.length > 0) {
      await tx.attendance.deleteMany({
        where: {
          gymId,
          id: { in: ids.attendanceIds },
          ...(keepMemberId ? { memberId: { not: keepMemberId } } : {}),
        },
      });
    }
    if (ids.leadFollowUpIds.length > 0) {
      await tx.leadFollowUp.deleteMany({
        where: { gymId, id: { in: ids.leadFollowUpIds } },
      });
    }
    if (ids.leadIds.length > 0) {
      await tx.lead.deleteMany({
        where: { gymId, id: { in: ids.leadIds } },
      });
    }
    if (ids.orderLineIds.length > 0) {
      await tx.orderLine.deleteMany({
        where: {
          gymId,
          id: { in: ids.orderLineIds },
          ...(keepMemberId ? { memberId: { not: keepMemberId } } : {}),
          ...(keepProductId ? { productId: { not: keepProductId } } : {}),
        },
      });
    }
    if (ids.supplementInvoiceIds.length > 0) {
      await tx.supplementGstInvoice.deleteMany({
        where: { gymId, id: { in: ids.supplementInvoiceIds } },
      });
    }
    if (productIdsToDelete.length > 0) {
      await tx.product.deleteMany({
        where: { gymId, id: { in: productIdsToDelete } },
      });
    }
    if (ids.invoiceTransactionIds.length > 0) {
      await tx.invoiceTransaction.deleteMany({
        where: { gymId, id: { in: ids.invoiceTransactionIds } },
      });
    }
    if (ids.billIds.length > 0) {
      await tx.bill.deleteMany({
        where: {
          gymId,
          id: { in: ids.billIds },
          ...(keepMemberId ? { memberId: { not: keepMemberId } } : {}),
        },
      });
    }
    if (ids.paymentIds.length > 0) {
      await tx.payment.deleteMany({
        where: {
          gymId,
          id: { in: ids.paymentIds },
          ...(keepMemberId ? { memberId: { not: keepMemberId } } : {}),
        },
      });
    }
    if (ids.membershipIds.length > 0) {
      await tx.membership.deleteMany({
        where: {
          gymId,
          id: { in: ids.membershipIds },
          ...(keepMemberId ? { memberId: { not: keepMemberId } } : {}),
        },
      });
    }
    if (memberIdsToDelete.length > 0) {
      await tx.member.deleteMany({
        where: { gymId, id: { in: memberIdsToDelete } },
      });
    }
    if (ids.expenseIds.length > 0) {
      await tx.expense.deleteMany({
        where: { gymId, id: { in: ids.expenseIds } },
      });
    }
    if (ids.salaryIds.length > 0) {
      await tx.salary.deleteMany({
        where: { gymId, id: { in: ids.salaryIds } },
      });
    }

    await tx.setting.update({
      where: { gymId_key: { gymId, key: SAMPLE_MANIFEST_KEY } },
      data: {
        value: JSON.stringify({
          active: false,
          version: 1,
          seededAt: manifest.seededAt,
          clearedAt,
          ids: {
            ...emptyIds(),
            starterPlanIds: ids.starterPlanIds,
          },
        } satisfies WorkspaceSampleManifest),
      },
    });
  });

  safeRevalidateDashboardTags(gymId);
  return true;
}
