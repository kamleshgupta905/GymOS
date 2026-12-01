import * as webpush from "web-push";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isAllowedPushEndpoint } from "./push-endpoint";
export async function deliverMemberPush(db: PrismaClient = prisma) {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) return;
  webpush.setVapidDetails(subject, publicKey, privateKey);
  const rows = await db.$queryRaw<
    Array<{ id: string; gymId: string; memberId: string }>
  >`UPDATE "MemberNotification" SET "pushStatus" = 'PROCESSING', attempts = attempts + 1 WHERE id = (SELECT id FROM "MemberNotification" WHERE "pushStatus" = 'PENDING' ORDER BY "createdAt" FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id, "gymId", "memberId"`;
  const notification = rows[0];
  if (!notification) return;
  const devices = await db.memberPushDevice.findMany({
    where: {
      gymId: notification.gymId,
      memberId: notification.memberId,
      Member: { deletedAt: null },
    },
    take: 10,
  });
  let failed = false;
  for (const device of devices) {
    if (!isAllowedPushEndpoint(device.endpoint)) {
      failed = true;
      continue;
    }
    try {
      // Lock-screen content is deliberately generic; details stay in the authenticated inbox.
      await webpush.sendNotification(
        {
          endpoint: device.endpoint,
          keys: { p256dh: device.p256dh, auth: device.auth },
        },
        JSON.stringify({
          title: "GymOS Member",
          body: "You have a new gym update.",
          url: "/member",
        }),
        { TTL: 3600, timeout: 10000 },
      );
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410)
        await db.memberPushDevice.deleteMany({ where: { id: device.id } });
      else failed = true;
    }
  }
  await db.memberNotification.update({
    where: { id: notification.id },
    data: {
      pushStatus: failed
        ? "FAILED"
        : devices.length
          ? "SUBMITTED"
          : "NO_DEVICE",
    },
  });
}
