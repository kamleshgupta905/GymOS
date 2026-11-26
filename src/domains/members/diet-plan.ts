import { prisma } from "@/lib/prisma";

export async function getDietPlanAssignment(gymId: string, memberId: string) {
  return prisma.dietPlanAssignment.findFirst({
    where: { gymId, memberId },
    orderBy: { assignedAt: "desc" },
  });
}

export async function assignDietPlan(
  gymId: string,
  memberId: string,
  data: { title: string; linkUrl?: string; notes?: string },
) {
  return prisma.dietPlanAssignment.create({
    data: {
      gymId,
      memberId,
      title: data.title,
      linkUrl: data.linkUrl,
      notes: data.notes,
    },
  });
}

export async function getDietAssignmentInGym(gymId: string, id: string) {
  return prisma.dietPlanAssignment.findFirst({
    where: { id, gymId },
    select: { id: true, gymId: true, memberId: true },
  });
}

export async function markDietComplianceChecked(gymId: string, id: string) {
  await prisma.dietPlanAssignment.updateMany({
    where: { id, gymId },
    data: { complianceCheckedAt: new Date() },
  });
  return prisma.dietPlanAssignment.findFirst({
    where: { id, gymId },
  });
}
