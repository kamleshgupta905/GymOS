import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireMember, sameOrigin } from "@/domains/member-auth/session";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { enforceGymWriteEntitlement } from "@/lib/saas/entitlements";
import { todayIST } from "@/lib/date-only";
const schema = z.object({
  classId: z.string().min(1).max(100),
  cancel: z.boolean().default(false),
});
export async function GET(request: NextRequest) {
  const member = await requireMember(request);
  if (member instanceof NextResponse) return member;
  const classes = await prisma.gymClass.findMany({
    where: {
      gymId: member.gymId,
      startsAt: { gte: new Date() },
      status: "UPCOMING",
    },
    orderBy: { startsAt: "asc" },
    take: 50,
    select: {
      id: true,
      name: true,
      startsAt: true,
      endsAt: true,
      trainerName: true,
      capacity: true,
      ClassBooking: {
        where: { status: "CONFIRMED" },
        select: { memberId: true },
      },
    },
  });
  return NextResponse.json(
    classes.map(({ ClassBooking, ...row }) => ({
      ...row,
      bookingsCount: ClassBooking.length,
      booked: ClassBooking.some((b) => b.memberId === member.memberId),
    })),
    { headers: { "Cache-Control": "no-store" } },
  );
}
export async function POST(request: NextRequest) {
  if (!sameOrigin(request))
    return NextResponse.json(
      { error: "Request origin denied" },
      { status: 403 },
    );
  const member = await requireMember(request);
  if (member instanceof NextResponse) return member;
  const parsed = await parseJsonBody(request, schema);
  if (!parsed.ok) return parsed.response;
  try {
    const blocked = await enforceGymWriteEntitlement({ gymId: member.gymId });
    if (blocked) return blocked;
    await prisma.$transaction(async (tx) => {
      // Row lock serializes staff/member reservations and capacity checks on this path.
      const rows = await tx.$queryRaw<
        Array<{ id: string; capacity: number; startsAt: Date; status: string }>
      >`SELECT id, capacity, "startsAt", status FROM "GymClass" WHERE id = ${parsed.data.classId} AND "gymId" = ${member.gymId}::uuid FOR UPDATE`;
      const cls = rows[0];
      if (!cls || cls.startsAt <= new Date() || cls.status !== "UPCOMING")
        throw new Error("Class is unavailable");
      if (parsed.data.cancel) {
        await tx.classBooking.updateMany({
          where: {
            classId: cls.id,
            gymId: member.gymId,
            memberId: member.memberId,
          },
          data: { status: "CANCELLED" },
        });
        return;
      }
      const valid = await tx.member.findFirst({
        where: {
          id: member.memberId,
          gymId: member.gymId,
          deletedAt: null,
          status: "ACTIVE",
          nextRenewalDate: { gte: todayIST() },
        },
      });
      if (!valid) throw new Error("An active membership is required");
      const existing = await tx.classBooking.findUnique({
        where: {
          classId_memberId: { classId: cls.id, memberId: member.memberId },
        },
      });
      if (existing?.status === "CONFIRMED") return;
      const count = await tx.classBooking.count({
        where: { classId: cls.id, status: "CONFIRMED" },
      });
      if (count >= cls.capacity) throw new Error("Class is full");
      await tx.classBooking.upsert({
        where: {
          classId_memberId: { classId: cls.id, memberId: member.memberId },
        },
        create: {
          classId: cls.id,
          memberId: member.memberId,
          gymId: member.gymId,
        },
        update: { status: "CONFIRMED" },
      });
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Booking failed" },
      { status: 409 },
    );
  }
}
