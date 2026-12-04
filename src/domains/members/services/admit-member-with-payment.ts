import { prisma } from "@/lib/prisma";
import { MemberStatus } from "@prisma/client";
import { allocateNewMemberIdentity } from "@/lib/member-protection";
import { logAction } from "@/lib/audit-logger";
import { createPayment } from "@/lib/services/payment.service";
import { resolveOrCreateGymPlan } from "@/lib/services/plan-resolution";
import {
  validateMemberDisplayName,
  validateMemberPhoneDigits,
  validatePaymentCreateContext,
  normalizeStorageCalendarDate,
} from "@/lib/crud-business-validation";
import { createMemberSchema } from "@/lib/validators";
import type { z } from "zod";
import { markLeadConvertedByPhone } from "@/domains/leads/service";
import { getChargePolicy } from "@/lib/gym-settings/charge-policy";
import { assertAccountPlanLimitInTx } from "@/lib/saas/subscriptions";
import { memberApiDetailInclude, type MemberApiDetailDTO } from "../types";
import { clearWorkspaceSampleDataIfActive } from "@/lib/demo/workspace-sample-data";

export type AdmitMemberInput = z.infer<typeof createMemberSchema> & {
  admissionFee?: number | string;
  personalTrainingFee?: number | string;
};

export type AdmitMemberContext = {
  gymId: string;
  userId: string;
  isSuperAdmin?: boolean;
};

export async function admitMemberWithPayment(
  input: AdmitMemberInput,
  ctx: AdmitMemberContext
): Promise<MemberApiDetailDTO> {
  const {
    name,
    phone,
    gender,
    dateOfBirth,
    address,
    emergencyContact,
    planId: providedPlanId,
    startDate,
    amount,
    paymentMethod,
    paymentReference,
    packageDuration,
    isPersonalTrainer,
    friendsFamilyDiscount,
    monthlyRate,
    studentOrGymfloPlan,
    specialOccasion,
    admissionFee,
    personalTrainingFee,
  } = input;

  await clearWorkspaceSampleDataIfActive(ctx.gymId);

  const existingMember = await prisma.member.findFirst({
    where: { phone, gymId: ctx.gymId },
  });
  if (existingMember) {
    throw new AdmitMemberError("Member with this phone number already exists", "DUPLICATE_PHONE");
  }

  validateMemberDisplayName(name);
  validateMemberPhoneDigits(phone);

  const policy = await getChargePolicy(ctx.gymId);
  const planAmount = parseFloat(String(amount || "0"));
  const admissionAmount = parseFloat(
    String(admissionFee ?? (admissionFee === undefined ? policy.admissionFee : 0))
  );
  const ptAmount = parseFloat(String(personalTrainingFee || "0"));
  const totalPaymentAmount = planAmount + admissionAmount + ptAmount;

  if (!paymentMethod) {
    throw new AdmitMemberError("Payment method is required for new admissions", "VALIDATION");
  }
  if (!Number.isFinite(totalPaymentAmount) || totalPaymentAmount <= 0) {
    throw new AdmitMemberError("Payment amount is required for new admissions", "VALIDATION");
  }

  const start = normalizeStorageCalendarDate(startDate);
  validatePaymentCreateContext({ amount: totalPaymentAmount, paymentDate: start });

  const paymentNotes: string[] = [];
  if (packageDuration) paymentNotes.push(`Package: ${packageDuration}`);
  if (isPersonalTrainer) paymentNotes.push("Personal Trainer (PT)");
  if (friendsFamilyDiscount) paymentNotes.push("Friends & Family Discount");
  if (monthlyRate) paymentNotes.push(`Monthly Rate: ₹${monthlyRate}`);
  if (studentOrGymfloPlan) paymentNotes.push("Student / Fitness360 Plan (2 people)");
  if (specialOccasion) paymentNotes.push(`Special Offer: ${specialOccasion}`);
  if (admissionAmount > 0) paymentNotes.push(`Admission Fee: ₹${admissionAmount}`);
  if (ptAmount > 0) paymentNotes.push(`PT Fee: ₹${ptAmount}`);
  if (admissionAmount > 0 || ptAmount > 0) {
    paymentNotes.push(`Plan Amount: ₹${planAmount}, Total: ₹${totalPaymentAmount}`);
  }

  const member = await prisma.$transaction(async (tx) => {
    await assertAccountPlanLimitInTx({
      tx,
      gymId: ctx.gymId,
      target: "members",
      isSuperAdmin: ctx.isSuperAdmin,
      actorUserId: ctx.userId,
    });

    const resolvedPlan = await resolveOrCreateGymPlan(tx, {
      gymId: ctx.gymId,
      planId: providedPlanId,
      amount: planAmount > 0 ? planAmount : totalPaymentAmount,
      duration: packageDuration || null,
    });

    const identity = await allocateNewMemberIdentity(phone, ctx.gymId, tx);

    const newMember = await tx.member.create({
      data: {
        id: identity.id,
        externalCode: identity.externalCode,
        gymId: ctx.gymId,
        name,
        phone,
        gender: gender || null,
        dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : null,
        address: address || null,
        emergencyContact: emergencyContact || null,
        status: MemberStatus.ACTIVE,
        joinDate: start,
        createdById: ctx.userId,
      },
    });

    await createPayment(
      {
        memberId: newMember.id,
        gymId: ctx.gymId,
        amount: totalPaymentAmount,
        paymentMethod,
        paymentDate: start,
        planId: resolvedPlan.id,
        duration: packageDuration || null,
        userId: ctx.userId,
        notes: paymentNotes.length > 0 ? paymentNotes.join("; ") : undefined,
        reference: paymentReference || null,
        packageDuration: packageDuration || null,
        isPersonalTrainer: isPersonalTrainer || false,
        friendsFamilyDiscount: friendsFamilyDiscount || false,
        monthlyRate: monthlyRate ? parseFloat(monthlyRate.toString()) : null,
        studentGymfloPlan: studentOrGymfloPlan || false,
        specialOccasion: specialOccasion || null,
      },
      { tx }
    );

    return newMember;
  });

  const memberWithMembership = await prisma.member.findUnique({
    where: { id: member.id },
    include: memberApiDetailInclude,
  });

  if (!memberWithMembership) {
    throw new AdmitMemberError("Member created but could not be loaded", "INTERNAL");
  }

  await logAction(ctx.userId, "member_created", "Member", member.id, {
    name: member.name,
    phone: member.phone,
  });

  await markLeadConvertedByPhone(ctx.gymId, phone, member.id).catch(() => null);

  return memberWithMembership;
}

export class AdmitMemberError extends Error {
  constructor(
    message: string,
    readonly code: "DUPLICATE_PHONE" | "VALIDATION" | "INTERNAL"
  ) {
    super(message);
    this.name = "AdmitMemberError";
  }
}
