import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { toDateOnlyIST, timestampBoundsForISTDate } from "@/lib/date-only";
import { ATTENDANCE_RULES } from "../rules";
import { assertFreshGymQr, readGymAttendanceQr } from "../gym-qr";
export class AttendanceRequestError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export async function recordMemberQrAttendance(
  input: {
    gymId: string;
    memberId: string;
    qrData: string;
    action: "checkin" | "checkout";
    requestId: string;
  },
  db: PrismaClient = prisma,
) {
  let challenge: ReturnType<typeof readGymAttendanceQr>;
  try {
    challenge = readGymAttendanceQr(input.qrData, input.gymId);
  } catch (e) {
    throw new AttendanceRequestError(
      e instanceof Error ? e.message : "Invalid QR",
    );
  }
  const requestHash = createHash("sha256")
    .update(JSON.stringify([input.qrData, input.action]))
    .digest("hex");
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.gymId + ":attendance:" + input.memberId}, 0))`;
      const requestKey = {
        gymId: input.gymId,
        memberId: input.memberId,
        requestId: input.requestId,
      };
      const prior = await tx.memberAttendanceRequest.findUnique({
        where: { gymId_memberId_requestId: requestKey },
      });
      if (prior) {
        if (prior.requestHash !== requestHash)
          throw new AttendanceRequestError(
            "This request was already used for another scan",
            409,
          );
        return prior.response;
      }
      const [{ now }] = await tx.$queryRaw<
        Array<{ now: Date }>
      >`SELECT clock_timestamp() AS now`;
      try {
        assertFreshGymQr(challenge, now.getTime());
      } catch (e) {
        throw new AttendanceRequestError(
          e instanceof Error ? e.message : "QR expired",
        );
      }
      const member = await tx.member.findFirst({
        where: { id: input.memberId, gymId: input.gymId, deletedAt: null },
        select: { status: true, nextRenewalDate: true },
      });
      if (!member || member.status !== "ACTIVE")
        throw new AttendanceRequestError(
          "Your membership is not active. Please contact the front desk",
          403,
        );
      const today = toDateOnlyIST(now);
      if (member.nextRenewalDate && member.nextRenewalDate < today)
        throw new AttendanceRequestError(
          "Your membership has expired. Please renew at the front desk",
          403,
        );
      const { start, end } = timestampBoundsForISTDate(today);
      const open = await tx.attendance.findFirst({
        where: {
          gymId: input.gymId,
          memberId: input.memberId,
          checkIn: { gte: start, lt: end },
          checkOut: null,
        },
        orderBy: { checkIn: "desc" },
      });
      let attendance;
      let message: string;
      if (input.action === "checkin") {
        if (
          !open &&
          (await tx.attendance.count({
            where: {
              gymId: input.gymId,
              memberId: input.memberId,
              checkIn: { gte: start, lt: end },
            },
          })) >= ATTENDANCE_RULES.MAX_CHECKINS_PER_DAY
        )
          throw new AttendanceRequestError(
            "Daily check-in limit reached. Please ask the front desk for assistance",
            409,
          );
        attendance =
          open ??
          (await tx.attendance.create({
            data: {
              gymId: input.gymId,
              memberId: input.memberId,
              method: "QR_CODE",
              checkIn: now,
            },
          }));
        message = open
          ? "You are already checked in"
          : "Checked in successfully";
      } else {
        if (!open)
          throw new AttendanceRequestError(
            "You are not currently checked in",
            409,
          );
        attendance = await tx.attendance.update({
          where: { id: open.id },
          data: { checkOut: now },
        });
        message = "Checked out successfully";
      }
      const response = {
        id: attendance.id,
        action: input.action,
        message,
        checkIn: attendance.checkIn.toISOString(),
        checkOut: attendance.checkOut?.toISOString() ?? null,
      } satisfies Prisma.InputJsonObject;
      await tx.memberAttendanceRequest.create({
        data: {
          ...requestKey,
          attendanceId: attendance.id,
          requestHash,
          response,
        },
      });
      // Request receipts are short-lived; attendance history remains intact.
      await tx.memberAttendanceRequest.deleteMany({
        where: {
          gymId: input.gymId,
          memberId: input.memberId,
          createdAt: { lt: new Date(now.getTime() - 7 * 86400000) },
        },
      });
      return response;
    },
    { timeout: 15000 },
  );
}
