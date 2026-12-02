import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/domains/member-auth/session";
import { todayIST } from "@/lib/date-only";
import { AttendanceAdapter } from "@/domains/attendance/adapters/attendance-adapter";
export async function GET(request: NextRequest) {
  const identity = await requireMember(request);
  if (identity instanceof NextResponse) return identity;
  const { gymId, memberId } = identity;
  const member = await prisma.member.findFirst({
    where: { id: memberId, gymId, deletedAt: null },
    select: {
      id: true,
      name: true,
      status: true,
      nextRenewalDate: true,
      phone: true,
      Gym: { select: { name: true, phone: true } },
      Membership: {
        where: { gymId },
        orderBy: { endDate: "desc" },
        take: 5,
        select: {
          id: true,
          startDate: true,
          endDate: true,
          lifecycleStatus: true,
          Plan: { select: { name: true } },
        },
      },
      Payment: {
        where: { gymId },
        orderBy: { receivedAt: "desc" },
        take: 30,
        select: {
          id: true,
          amount: true,
          receivedAt: true,
          method: true,
          status: true,
        },
      },
      Attendance: {
        where: { gymId },
        orderBy: { checkIn: "desc" },
        take: 30,
        select: { id: true, checkIn: true, checkOut: true },
      },
      Workout: {
        where: { gymId },
        orderBy: { date: "desc" },
        take: 10,
        select: {
          id: true,
          name: true,
          description: true,
          date: true,
          WorkoutExercise: true,
        },
      },
      DietPlanAssignment: {
        where: { gymId },
        orderBy: { assignedAt: "desc" },
        take: 5,
        select: { id: true, title: true, notes: true, linkUrl: true },
      },
    },
  });
  if (!member)
    return NextResponse.json({ error: "Member unavailable" }, { status: 404 });
  const remainingDays = member.nextRenewalDate
    ? Math.max(
        0,
        Math.ceil(
          (member.nextRenewalDate.getTime() - todayIST().getTime()) / 86400000,
        ),
      )
    : 0;
  const balance = await prisma.bill.aggregate({
    where: { gymId, memberId, deletedAt: null },
    _sum: { dueAmount: true },
  });
  const pendingDues = new Prisma.Decimal(balance._sum.dueAmount || 0).toFixed(
    2,
  );
  const qr = await new AttendanceAdapter().buildSignedQrPayload(
    gymId,
    memberId,
  );
  return NextResponse.json(
    { ...member, remainingDays, pendingDues, qrData: qr.qrData },
    { headers: { "Cache-Control": "no-store" } },
  );
}
