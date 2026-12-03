/** Real PostgreSQL checks; never run against customer databases. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { createGymAttendanceQr } from "../src/domains/attendance/gym-qr";
import { recordMemberQrAttendance } from "../src/domains/attendance/services/member-checkin";
import { AttendanceAdapter } from "../src/domains/attendance/adapters/attendance-adapter";
import {
  getActiveMembersWhere,
  getExpiredMembersWhere,
} from "../src/lib/queries/member-status";
import { todayIST, timestampBoundsForISTDate } from "../src/lib/date-only";
const db = new PrismaClient();
if (
  process.env.GYMOS_DISPOSABLE_DB !== "1" ||
  !process.env.DATABASE_URL?.includes("gymos_test")
)
  throw new Error("Disposable gymos_test database required");
process.env.QR_SECRET = "disposable-attendance-test-key-at-least-32-characters";
const suffix = randomUUID();
let accountId: string;
let gymId: string;
let otherGymId: string;
let checks = 0;
function check(value: unknown, name: string) {
  assert.ok(value, name);
  checks++;
  console.log(`PASS ${name}`);
}
async function main() {
  const today = todayIST();
  const yesterday = new Date(today.getTime() - 86400000);
  const tomorrow = new Date(today.getTime() + 86400000);
  accountId = (
    await db.account.create({
      data: { name: `attendance-test-${suffix}`, status: "ACTIVE" },
    })
  ).id;
  gymId = (
    await db.gym.create({ data: { accountId, name: "Attendance fixture" } })
  ).id;
  otherGymId = (
    await db.gym.create({ data: { accountId, name: "Another branch" } })
  ).id;
  const plan = await db.plan.create({
    data: {
      id: randomUUID(),
      gymId,
      name: "Test membership",
      durationDays: 30,
      price: 999,
    },
  });
  const current = await db.member.create({
    data: {
      id: randomUUID(),
      gymId,
      name: "Ankit Das",
      phone: "919876543210",
      nextRenewalDate: today,
    },
  });
  const expired = await db.member.create({
    data: {
      id: randomUUID(),
      gymId,
      name: "Expired test",
      phone: "919876543211",
      nextRenewalDate: yesterday,
    },
  });
  const future = await db.member.create({
    data: {
      id: randomUUID(),
      gymId,
      name: "Future test",
      phone: "919876543212",
      nextRenewalDate: tomorrow,
    },
  });
  await db.membership.createMany({
    data: [
      {
        gymId,
        memberId: current.id,
        planId: plan.id,
        startDate: yesterday,
        endDate: today,
        amount: 999,
      },
      {
        gymId,
        memberId: expired.id,
        planId: plan.id,
        startDate: yesterday,
        endDate: yesterday,
        amount: 999,
      },
      {
        gymId,
        memberId: future.id,
        planId: plan.id,
        startDate: tomorrow,
        endDate: new Date(tomorrow.getTime() + 86400000),
        amount: 999,
      },
    ],
  });
  check(
    (await db.member.count({ where: getActiveMembersWhere({ gymId }) })) === 1,
    "last membership day is active; future membership is not active yet",
  );
  check(
    (await db.member.count({ where: getExpiredMembersWhere({ gymId }) })) === 1,
    "last membership day is not expired",
  );
  check(
    (await db.member.count({
      where: getActiveMembersWhere({ gymId, OR: [{ name: current.name }] }),
    })) === 1,
    "name filters and legitimate legacy names remain visible",
  );
  const qr = createGymAttendanceQr(gymId);
  const input = {
    gymId,
    memberId: current.id,
    qrData: qr.qrData,
    action: "checkin" as const,
    requestId: randomUUID(),
  };
  const concurrent = await Promise.all(
    Array.from({ length: 10 }, () => recordMemberQrAttendance(input, db)),
  );
  for (const response of concurrent) assert.deepEqual(response, concurrent[0]);
  check(true, "concurrent retries return the same durable receipt");
  check(
    (await db.attendance.count({ where: { gymId, memberId: current.id } })) ===
      1,
    "concurrent scans create one attendance record",
  );
  const again = await recordMemberQrAttendance(
    { ...input, requestId: randomUUID() },
    db,
  );
  check(
    (again as { message: string }).message.includes("already checked in"),
    "another scan does not toggle checkout",
  );
  const out = {
    ...input,
    action: "checkout" as const,
    requestId: randomUUID(),
  };
  await recordMemberQrAttendance(out, db);
  const original = await recordMemberQrAttendance(input, db);
  check(
    (original as { checkOut: null }).checkOut === null,
    "replayed check-in returns its original response after checkout",
  );
  await assert.rejects(
    () => recordMemberQrAttendance({ ...input, action: "checkout" }, db),
    /another scan/,
  );
  checks++;
  await assert.rejects(
    () =>
      recordMemberQrAttendance(
        {
          ...input,
          requestId: randomUUID(),
          qrData: createGymAttendanceQr(otherGymId).qrData,
        },
        db,
      ),
    /own gym/,
  );
  checks++;
  await assert.rejects(
    () =>
      recordMemberQrAttendance(
        {
          ...input,
          requestId: randomUUID(),
          qrData: createGymAttendanceQr(gymId, Date.now() - 180000).qrData,
        },
        db,
      ),
    /expired/,
  );
  checks++;
  await assert.rejects(
    () =>
      recordMemberQrAttendance(
        { ...input, memberId: expired.id, requestId: randomUUID() },
        db,
      ),
    /expired/,
  );
  checks++;
  await assert.rejects(
    () =>
      recordMemberQrAttendance(
        {
          ...input,
          requestId: randomUUID(),
          qrData: input.qrData.slice(0, 50) + "broken",
        },
        db,
      ),
    /own gym/,
  );
  checks++;
  const attendance = await db.attendance.findFirstOrThrow({
    where: { gymId, memberId: current.id },
  });
  await assert.rejects(() =>
    db.memberAttendanceRequest.create({
      data: {
        gymId: otherGymId,
        memberId: current.id,
        requestId: randomUUID(),
        attendanceId: attendance.id,
        requestHash: "cross-branch",
        response: {},
      },
    }),
  );
  checks++;
  const adapter = new AttendanceAdapter(db);
  await Promise.all(
    Array.from({ length: 10 }, () =>
      adapter.checkIn({ gymId, memberId: current.id, method: "QR_CODE" }),
    ),
  );
  check(
    (await db.attendance.count({ where: { gymId, memberId: current.id } })) ===
      2,
    "staff scans also serialize and debounce duplicate frames",
  );
  check(
    (await db.attendance.count({
      where: { gymId, memberId: current.id, checkOut: null },
    })) === 1,
    "staff duplicate scan does not immediately check out",
  );
  const { start } = timestampBoundsForISTDate(today);
  const midnightRow = await db.attendance.create({
    data: {
      gymId,
      memberId: future.id,
      checkIn: new Date(start.getTime() + 60000),
    },
  });
  const list = await adapter.listAttendance({
    gymId,
    date: today.toISOString().slice(0, 10),
  });
  check(
    list.attendance.some((a) => a.id === midnightRow.id),
    "IST midnight attendance appears on the correct calendar day",
  );
  check(
    (
      await adapter.listAttendance({
        gymId: otherGymId,
        date: today.toISOString().slice(0, 10),
      })
    ).attendance.length === 0,
    "attendance is isolated by gym",
  );
  console.log(
    `${checks} member attendance PostgreSQL assertions passed; no external messages sent.`,
  );
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (accountId) {
      const where = { gymId: { in: [gymId, otherGymId].filter(Boolean) } };
      await db.memberAttendanceRequest.deleteMany({ where });
      await db.attendance.deleteMany({ where });
      await db.membership.deleteMany({ where });
      await db.member.deleteMany({ where });
      await db.plan.deleteMany({ where });
      await db.gym.deleteMany({ where: { accountId } });
      await db.account.delete({ where: { id: accountId } });
    }
    await db.$disconnect();
  });
