import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
const schema = z.object({
  membershipId: z.string().min(1),
  gymIds: z.array(z.string().uuid()).max(100),
});
export async function POST(request: NextRequest) {
  const ctx = await requireAuthorizedGymContext(request, { adminOnly: true });
  if (ctx instanceof NextResponse) return ctx;
  const parsed = await parseJsonBody(request, schema);
  if (!parsed.ok) return parsed.response;
  const gym = await prisma.gym.findUniqueOrThrow({
    where: { id: ctx.gymId },
    select: { accountId: true },
  });
  const actor = await prisma.accountMembership.findUnique({
    where: {
      userId_accountId: {
        userId: ctx.session.user.id,
        accountId: gym.accountId,
      },
    },
    select: { gymId: true },
  });
  if (actor?.gymId)
    return NextResponse.json(
      { error: "Account-wide admin access required" },
      { status: 403 },
    );
  const membership = await prisma.accountMembership.findFirst({
    where: {
      id: parsed.data.membershipId,
      accountId: gym.accountId,
      isActive: true,
    },
  });
  if (!membership || !membership.gymId)
    return NextResponse.json(
      { error: "Select a branch-scoped staff membership" },
      { status: 400 },
    );
  const gymIds = [...new Set(parsed.data.gymIds)];
  const count = await prisma.gym.count({
    where: { id: { in: gymIds }, accountId: gym.accountId },
  });
  if (count !== gymIds.length)
    return NextResponse.json(
      { error: "All branches must belong to this business" },
      { status: 403 },
    );
  await prisma.$transaction(async (tx) => {
    await tx.staffBranchAssignment.deleteMany({
      where: { membershipId: membership.id },
    });
    await tx.staffBranchAssignment.createMany({
      data: gymIds.map((gymId) => ({
        membershipId: membership.id,
        gymId,
        accountId: gym.accountId,
      })),
    });
    await tx.auditLog.create({
      data: {
        gymId: ctx.gymId,
        userId: ctx.session.user.id,
        action: "STAFF_BRANCH_GRANTS_UPDATED",
        entityType: "AccountMembership",
        entityId: membership.id,
        details: { gymIds },
      },
    });
  });
  return NextResponse.json({ success: true });
}

export async function GET(request: NextRequest) {
  const ctx = await requireAuthorizedGymContext(request, { adminOnly: true });
  if (ctx instanceof NextResponse) return ctx;
  const gym = await prisma.gym.findUniqueOrThrow({
    where: { id: ctx.gymId },
    select: { accountId: true },
  });
  const actor = await prisma.accountMembership.findUnique({
    where: {
      userId_accountId: {
        userId: ctx.session.user.id,
        accountId: gym.accountId,
      },
    },
    select: { gymId: true },
  });
  if (actor?.gymId)
    return NextResponse.json(
      { error: "Account-wide admin access required" },
      { status: 403 },
    );
  const [memberships, branches] = await Promise.all([
    prisma.accountMembership.findMany({
      where: { accountId: gym.accountId, isActive: true, gymId: { not: null } },
      select: {
        id: true,
        gymId: true,
        role: true,
        User: { select: { name: true } },
        BranchAssignments: { select: { gymId: true } },
      },
    }),
    prisma.gym.findMany({
      where: { accountId: gym.accountId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  return NextResponse.json(
    { memberships, branches },
    { headers: { "Cache-Control": "no-store" } },
  );
}
