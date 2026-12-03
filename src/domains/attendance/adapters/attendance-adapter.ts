import { prisma } from "@/lib/prisma";
import {
  AttendanceMethod,
  MemberStatus,
  type Attendance,
  type PrismaClient,
} from "@prisma/client";
import {
  todayIST,
  toDateOnlyIST,
  timestampBoundsForISTDate,
} from "@/lib/date-only";
import { signQRData, verifyQRData } from "@/lib/qr-signing";
import type { IAttendanceQrService, IAttendanceService } from "../interfaces";
import type {
  AttendanceCheckInInputDTO,
  AttendanceDTO,
  AttendanceListResultDTO,
  AttendanceListRowDTO,
  AttendanceQrPayloadDTO,
  ListAttendanceParams,
} from "../types";

type AttendanceQrPayload = {
  memberId: string;
  timestamp: string;
  type: string;
};

function isAttendanceQrPayload(data: unknown): data is AttendanceQrPayload {
  if (data === null || typeof data !== "object") return false;
  const o = data as Record<string, unknown>;
  return (
    typeof o.memberId === "string" &&
    typeof o.timestamp === "string" &&
    o.type === "attendance"
  );
}

function methodToSource(method: AttendanceMethod): AttendanceDTO["source"] {
  if (method === "QR_CODE") return "QR";
  return "MANUAL";
}

type AttendanceWithMember = Attendance & {
  Member?: { id: string; name: string; phone: string };
};

function toAttendanceDTO(a: AttendanceWithMember): AttendanceDTO {
  return {
    id: a.id,
    gymId: a.gymId,
    memberId: a.memberId,
    date: toDateOnlyIST(a.checkIn),
    checkInAt: a.checkIn,
    checkOutAt: a.checkOut,
    source: methodToSource(a.method),
    member: a.Member
      ? { id: a.Member.id, name: a.Member.name, phone: a.Member.phone }
      : undefined,
  };
}

/**
 * Prisma-backed attendance + QR signing (aligned with legacy API routes).
 */
export class AttendanceAdapter
  implements IAttendanceService, IAttendanceQrService
{
  constructor(private db: PrismaClient = prisma) {}
  async checkIn(input: AttendanceCheckInInputDTO): Promise<AttendanceDTO> {
    return this.toggle(input);
  }
  private async toggle(
    input: AttendanceCheckInInputDTO,
    qrCodeData?: string,
  ): Promise<AttendanceDTO> {
    const { gymId, memberId, at, method = "MANUAL" } = input;

    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${gymId + ":attendance:" + memberId}, 0))`;
        const member = await tx.member.findFirst({
          where: { id: memberId, gymId, deletedAt: null },
          select: { id: true, status: true, nextRenewalDate: true },
        });
        if (!member) throw new Error("Member not found");
        if (member.nextRenewalDate && member.nextRenewalDate < todayIST())
          throw new Error("Membership expired");
        if (member.status !== MemberStatus.ACTIVE)
          throw new Error(
            `Member status is ${member.status}. Only ACTIVE members can check in.`,
          );
        const when = at ?? new Date();
        const { start, end } = timestampBoundsForISTDate(toDateOnlyIST(when));
        const existing = await tx.attendance.findFirst({
          where: {
            memberId,
            gymId,
            checkIn: { gte: start, lt: end },
            checkOut: null,
          },
          orderBy: { checkIn: "desc" },
        });
        const include = {
          Member: { select: { id: true, name: true, phone: true } },
        } as const;
        if (existing) {
          // Camera frames and repeated taps must not immediately turn a check-in into a check-out.
          const duplicate = Date.now() - existing.checkIn.getTime() < 5000;
          const row = await tx.attendance.update({
            where: { id: existing.id },
            data: duplicate ? {} : { checkOut: when },
            include,
          });
          return toAttendanceDTO(row);
        }
        return toAttendanceDTO(
          await tx.attendance.create({
            data: { memberId, gymId, method, checkIn: when, qrCodeData },
            include,
          }),
        );
      },
      { timeout: 15000 },
    );
  }

  async checkOut(attendanceId: string, gymId: string): Promise<AttendanceDTO> {
    const row = await this.db.attendance.findFirst({
      where: { id: attendanceId, gymId },
    });
    if (!row) {
      throw new Error("Attendance not found");
    }
    const updated = await this.db.attendance.update({
      where: { id: attendanceId },
      data: { checkOut: new Date() },
    });
    return toAttendanceDTO(updated);
  }

  async listAttendance(
    params: ListAttendanceParams,
  ): Promise<AttendanceListResultDTO> {
    const { gymId, memberId, date, startDate, endDate } = params;
    const where: {
      gymId: string;
      memberId?: string;
      checkIn?: { gte?: Date; lt?: Date; lte?: Date };
    } = { gymId };

    if (memberId) {
      where.memberId = memberId;
    }

    if (date) {
      const { start, end } = timestampBoundsForISTDate(date);
      where.checkIn = { gte: start, lt: end };
    } else if (startDate || endDate) {
      where.checkIn = {};
      if (startDate)
        where.checkIn.gte = timestampBoundsForISTDate(startDate).start;
      if (endDate) where.checkIn.lt = timestampBoundsForISTDate(endDate).end;
    }

    const rows = await this.db.attendance.findMany({
      where,
      include: {
        Member: {
          select: {
            id: true,
            name: true,
            phone: true,
            photo: true,
          },
        },
      },
      orderBy: { checkIn: "desc" },
    });

    const attendance: AttendanceListRowDTO[] = rows.map((a) => ({
      id: a.id,
      memberId: a.memberId,
      gymId: a.gymId,
      checkIn: a.checkIn,
      checkOut: a.checkOut,
      method: a.method,
      Member: a.Member,
    }));

    return {
      attendance,
      stats: {
        totalRecords: attendance.length,
        checkedIn: attendance.filter((a) => !a.checkOut).length,
        checkedOut: attendance.filter((a) => a.checkOut).length,
        byMethod: {
          manual: attendance.filter((a) => a.method === "MANUAL").length,
          qrCode: attendance.filter((a) => a.method === "QR_CODE").length,
          rfid: attendance.filter((a) => a.method === "RFID").length,
          biometric: attendance.filter((a) => a.method === "BIOMETRIC").length,
          geofence: attendance.filter((a) => a.method === "GEOFENCE").length,
        },
      },
    };
  }

  async listAttendanceForMember(
    gymId: string,
    memberId: string,
    from: Date,
    to: Date,
  ): Promise<AttendanceDTO[]> {
    const rows = await this.db.attendance.findMany({
      where: {
        gymId,
        memberId,
        checkIn: { gte: from, lte: to },
      },
      orderBy: { checkIn: "desc" },
    });
    return rows.map((a) => toAttendanceDTO(a));
  }

  async buildSignedQrPayload(
    gymId: string,
    memberId: string,
  ): Promise<AttendanceQrPayloadDTO> {
    const member = await this.db.member.findFirst({
      where: { id: memberId, gymId, deletedAt: null },
      select: {
        id: true,
        name: true,
        phone: true,
        status: true,
      },
    });
    if (!member) {
      throw new Error("Member not found");
    }
    const qrPayload = {
      memberId: member.id,
      timestamp: new Date().toISOString(),
      type: "attendance" as const,
    };
    return {
      qrData: signQRData(qrPayload),
      memberId: member.id,
      Member: {
        name: member.name,
        phone: member.phone,
        status: member.status,
      },
    };
  }

  async checkInWithSignedPayload(
    gymId: string,
    signedPayload: string,
  ): Promise<AttendanceDTO> {
    const verified = verifyQRData(signedPayload);
    if (!verified.valid || !isAttendanceQrPayload(verified.data)) {
      throw new Error("Invalid or tampered QR payload");
    }

    const { memberId, timestamp } = verified.data;
    const qrTimestamp = new Date(timestamp);
    const diffMinutes = (Date.now() - qrTimestamp.getTime()) / (1000 * 60);
    if (
      !Number.isFinite(diffMinutes) ||
      diffMinutes < -0.5 ||
      diffMinutes > 5
    ) {
      throw new Error("QR code expired");
    }

    return this.toggle({ gymId, memberId, method: "QR_CODE" }, signedPayload);
  }
}
