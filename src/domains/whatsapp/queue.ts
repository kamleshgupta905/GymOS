import { whatsAppAccountMaySend, hasWhatsAppAccess } from "./entitlement";
import { randomUUID } from "crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { decryptToken } from "./crypto";
import { normalizeWhatsAppPhone, type WhatsAppProvider } from "./provider";
export const DAILY_LIMIT = 45;
export const SEND_INTERVAL_SECONDS = 30;
export async function enqueueWhatsApp(
  input: {
    gymId: string;
    memberId: string;
    templateId?: string;
    message?: string;
    idempotencyKey: string;
    parameters: string[];
    scheduledAt?: Date;
    expiresAt: Date;
    campaignId?: string;
    bypassEntitlement?: boolean;
  },
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const gym = await tx.gym.findUnique({
      where: { id: input.gymId },
      select: { accountId: true },
    });
    if (!gym || (!input.bypassEntitlement && !(await hasWhatsAppAccess(gym.accountId, tx))))
      throw new Error(
        "An active 48-hour free trial or paid subscription is required for WhatsApp automation",
      );
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.gymId + ":" + input.idempotencyKey}, 0))`;
    const prior = await tx.outboundWhatsAppMessage.findUnique({
      where: {
        gymId_idempotencyKey: {
          gymId: input.gymId,
          idempotencyKey: input.idempotencyKey,
        },
      },
    });
    if (prior) return prior;
    const connection = await tx.whatsAppConnection.findUnique({
      where: { gymId: input.gymId },
    });
    if (!connection?.enabled || !connection.chargesApproved)
      throw new Error(
        "Connect WhatsApp and approve messaging for this gym first",
      );
    const sender = await tx.whatsAppSender.findUniqueOrThrow({
      where: { id: connection.senderId },
    });
    const linkedDevice = sender.provider === "LINKED_DEVICE";
    if (linkedDevice && sender.connectionStatus !== "CONNECTED")
      throw new Error(
        "Scan the WhatsApp QR and wait for Connected before sending",
      );
    const member = await tx.member.findFirst({
      where: { id: input.memberId, gymId: input.gymId, deletedAt: null },
    });
    const consent = await tx.memberMessagingConsent.findUnique({
      where: {
        gymId_memberId: { gymId: input.gymId, memberId: input.memberId },
      },
    });
    if (!member || !consent?.optedIn)
      throw new Error("Member consent is required");
    const template = input.templateId
      ? await tx.whatsAppTemplate.findFirst({
          where: { id: input.templateId, gymId: input.gymId, isApproved: true },
        })
      : null;
    if (!linkedDevice && !template?.metaTemplateName)
      throw new Error("An approved Meta template is required");
    let messageBody: string | undefined;
    if (linkedDevice) {
      messageBody =
        input.message?.trim() ||
        template?.body.replace(
          /\{\{(\d+)\}\}/g,
          (_, n: string) => input.parameters[Number(n) - 1] ?? "",
        );
      if (!messageBody || messageBody.length > 4000)
        throw new Error("Enter a message of 1 to 4000 characters");
    }
    if (input.expiresAt <= (input.scheduledAt || new Date()))
      throw new Error("Message expiration must follow scheduled time");
    if (
      input.campaignId &&
      !(await tx.whatsAppCampaign.findFirst({
        where: { id: input.campaignId, gymId: input.gymId, status: "QUEUED" },
      }))
    )
      throw new Error("Campaign is not queued");
    return tx.outboundWhatsAppMessage.upsert({
      where: {
        gymId_idempotencyKey: {
          gymId: input.gymId,
          idempotencyKey: input.idempotencyKey,
        },
      },
      update: {},
      create: {
        gymId: input.gymId,
        memberId: input.memberId,
        campaignId: input.campaignId,
        idempotencyKey: input.idempotencyKey,
        templateName: linkedDevice
          ? "linked-device-message"
          : template!.metaTemplateName!,
        messageBody,
        parameters: input.parameters,
        scheduledAt: input.scheduledAt,
        expiresAt: input.expiresAt,
      },
    });
  });
}
type Claimed = {
  id: string;
  gymId: string;
  memberId: string;
  senderId: string;
  phone: string;
  phoneNumberId: string;
  encryptedToken: string;
  templateName: string;
  languageCode: string;
  parameters: Prisma.JsonValue;
  claimToken: string;
  provider: string;
  messageBody: string | null;
};
async function reserve(
  tx: Prisma.TransactionClient,
  scopeKey: string,
  timezone: string,
) {
  // Upsert locks the quota row. A hard CHECK constraint also rejects values over 45.
  const rows = await tx.$queryRaw<Array<{ used: number }>>`
    INSERT INTO "WhatsAppDailyQuota" ("scopeKey", day, used)
    VALUES (${scopeKey}, (CURRENT_TIMESTAMP AT TIME ZONE ${timezone})::date, 1)
    ON CONFLICT ("scopeKey", day) DO UPDATE SET used = "WhatsAppDailyQuota".used + 1
      WHERE "WhatsAppDailyQuota".used < 45 RETURNING used`;
  return rows.length === 1;
}
const accountMaySend = whatsAppAccountMaySend;
export async function claimNext(
  workerId: string,
  db: PrismaClient = prisma,
): Promise<Claimed | null> {
  const claimToken = randomUUID();
  try {
    return await db.$transaction(
      async (tx) => {
        // A sender lock serializes all gyms sharing that sending account.
        const senders = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT s.id FROM "WhatsAppSender" s WHERE s.enabled = true
        AND (s.provider = 'META' OR (s."connectionStatus" = 'CONNECTED' AND s."sessionLeaseUntil" > NOW() AND s."sessionOwner" = ${workerId}))
        AND (s."leaseUntil" IS NULL OR s."leaseUntil" < NOW())
        AND (s."lastAttemptAt" IS NULL OR s."lastAttemptAt" <= NOW() - INTERVAL '30 seconds')
        AND NOT EXISTS (SELECT 1 FROM "WhatsAppDailyQuota" q WHERE q."scopeKey" = 'sender:' || s.id AND q.day = (NOW() AT TIME ZONE 'Asia/Kolkata')::date AND q.used >= 45)
        AND EXISTS (SELECT 1 FROM "OutboundWhatsAppMessage" m JOIN "WhatsAppConnection" c ON c."gymId" = m."gymId"
          JOIN "Member" p ON p.id = m."memberId" AND p."gymId" = m."gymId"
          JOIN "MemberMessagingConsent" o ON o."memberId" = p.id AND o."gymId" = p."gymId" AND o."optedIn"
          JOIN "Gym" g ON g.id = c."gymId" JOIN "Account" a ON a.id = g."accountId"
          LEFT JOIN "WhatsAppCampaign" k ON k.id = m."campaignId" AND k."gymId" = m."gymId"
          WHERE c."senderId" = s.id AND c.enabled AND c."chargesApproved" AND p."deletedAt" IS NULL AND (${accountMaySend})
          AND NOT EXISTS (SELECT 1 FROM "WhatsAppDailyQuota" q WHERE q."scopeKey" = 'gym:' || m."gymId"::text AND q.day = (NOW() AT TIME ZONE c.timezone)::date AND q.used >= 45)
          AND (m."campaignId" IS NULL OR k.status = 'QUEUED')
          AND m.status IN ('PENDING', 'SCHEDULED') AND m."scheduledAt" <= NOW() AND m."expiresAt" > NOW())
        ORDER BY s."lastAttemptAt" ASC NULLS FIRST FOR UPDATE SKIP LOCKED LIMIT 1`;
        if (!senders[0]) return null;
        const senderId = senders[0].id;
        const rows = await tx.$queryRaw<Array<Claimed & { timezone: string }>>`
        SELECT m.id, m."gymId", m."memberId", m."templateName", m."languageCode", m.parameters, m."messageBody", s.provider,
          c."senderId", c.timezone, p.phone, s."phoneNumberId", s."encryptedToken"
        FROM "OutboundWhatsAppMessage" m JOIN "WhatsAppConnection" c ON c."gymId" = m."gymId"
        JOIN "WhatsAppSender" s ON s.id = c."senderId"
        JOIN "Member" p ON p.id = m."memberId" AND p."gymId" = m."gymId"
        JOIN "MemberMessagingConsent" o ON o."memberId" = p.id AND o."gymId" = p."gymId" AND o."optedIn"
        JOIN "Gym" g ON g.id = c."gymId" JOIN "Account" a ON a.id = g."accountId"
        LEFT JOIN "WhatsAppCampaign" k ON k.id = m."campaignId" AND k."gymId" = m."gymId"
        WHERE c."senderId" = ${senderId} AND c.enabled AND c."chargesApproved" AND p."deletedAt" IS NULL
        AND (${accountMaySend})
        AND NOT EXISTS (SELECT 1 FROM "WhatsAppDailyQuota" q WHERE q."scopeKey" = 'gym:' || m."gymId"::text AND q.day = (NOW() AT TIME ZONE c.timezone)::date AND q.used >= 45)
        AND (m."campaignId" IS NULL OR k.status = 'QUEUED')
        AND m.status IN ('PENDING', 'SCHEDULED') AND m."scheduledAt" <= NOW() AND m."expiresAt" > NOW()
        ORDER BY m."scheduledAt" FOR UPDATE OF m, c SKIP LOCKED LIMIT 1`;
        const message = rows[0];
        if (!message) return null;
        // Both reservations roll back together if either limit is reached.
        if (
          !(await reserve(tx, `gym:${message.gymId}`, message.timezone)) ||
          !(await reserve(tx, `sender:${senderId}`, "Asia/Kolkata"))
        )
          throw new Error("QUOTA_FULL");
        await tx.$executeRaw`UPDATE "WhatsAppSender" SET "lastAttemptAt" = NOW(), "leaseUntil" = NOW() + INTERVAL '90 seconds', "leaseOwner" = ${claimToken} WHERE id = ${senderId}`;
        await tx.$executeRaw`UPDATE "OutboundWhatsAppMessage" SET status = 'PROCESSING', "claimToken" = ${claimToken}, "attemptedAt" = NOW(), "leaseUntil" = NOW() + INTERVAL '90 seconds', "updatedAt" = NOW() WHERE id = ${message.id}`;
        return { ...message, claimToken };
      },
      { timeout: 10000 },
    );
  } catch (e) {
    if (e instanceof Error && e.message === "QUOTA_FULL") return null;
    throw e;
  }
}
export async function recoverQueue(db: PrismaClient = prisma) {
  // A worker may die after provider acceptance. Recovery must never re-send.
  await db.$executeRaw`UPDATE "OutboundWhatsAppMessage" SET status = 'UNKNOWN', "errorCode" = 'WORKER_LEASE_EXPIRED', "updatedAt" = NOW() WHERE status = 'PROCESSING' AND "leaseUntil" < NOW()`;
  await db.$executeRaw`UPDATE "OutboundWhatsAppMessage" SET status = 'EXPIRED', "updatedAt" = NOW() WHERE status IN ('PENDING', 'SCHEDULED', 'PAUSED') AND "expiresAt" <= NOW()`;
  await db.$executeRaw`UPDATE "OutboundWhatsAppMessage" m SET status = 'CANCELLED', "errorCode" = 'CONSENT_REVOKED_OR_CAMPAIGN_STOPPED', "updatedAt" = NOW() WHERE m.status IN ('PENDING', 'SCHEDULED', 'PAUSED') AND (
    NOT EXISTS (SELECT 1 FROM "MemberMessagingConsent" c WHERE c."gymId" = m."gymId" AND c."memberId" = m."memberId" AND c."optedIn") OR
    (m."campaignId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "WhatsAppCampaign" k WHERE k.id = m."campaignId" AND k."gymId" = m."gymId" AND k.status = 'QUEUED')))`;
}
export async function processOne(
  workerId: string,
  provider: WhatsAppProvider,
  db: PrismaClient = prisma,
) {
  const job = await claimNext(workerId, db);
  if (!job) return false;
  // Local validation failures are definite non-sends; provider/network failures may be uncertain.
  let result: Awaited<ReturnType<WhatsAppProvider["send"]>>;
  try {
    const parameters =
      Array.isArray(job.parameters) &&
      job.parameters.every((p) => typeof p === "string")
        ? (job.parameters as string[])
        : [];
    const to = normalizeWhatsAppPhone(job.phone);
    if (!/^\d{10,15}$/.test(to)) throw new Error("INVALID_RECIPIENT");
    // Fence a suspended/stale worker and recheck opt-out/disconnect immediately before dispatch.
    const live = await db.$queryRaw<Array<{ id: string }>>`
      SELECT m.id FROM "OutboundWhatsAppMessage" m
      JOIN "WhatsAppConnection" c ON c."gymId" = m."gymId" AND c.enabled AND c."chargesApproved"
      JOIN "WhatsAppSender" s ON s.id = c."senderId" AND s.enabled
      JOIN "MemberMessagingConsent" o ON o."memberId" = m."memberId" AND o."gymId" = m."gymId" AND o."optedIn"
      JOIN "Gym" g ON g.id = m."gymId" JOIN "Account" a ON a.id = g."accountId"
      WHERE (${accountMaySend}) AND (s.provider = 'META' OR (s."connectionStatus" = 'CONNECTED' AND s."sessionLeaseUntil" > NOW() AND s."sessionOwner" = ${workerId}))
        AND m."expiresAt" > NOW() AND m.id = ${job.id} AND m."claimToken" = ${job.claimToken} AND m.status = 'PROCESSING'
        AND m."leaseUntil" > NOW() AND s."leaseOwner" = ${job.claimToken} AND s."leaseUntil" > NOW()`;
    if (!live.length) throw new Error("STALE_OR_REVOKED_DISPATCH");
    const token =
      job.provider === "META" ? decryptToken(job.encryptedToken) : "";
    result = await provider.send({
      to,
      senderId: job.senderId,
      provider: job.provider,
      messageBody: job.messageBody,
      phoneNumberId: job.phoneNumberId,
      token,
      templateName: job.templateName,
      languageCode: job.languageCode,
      parameters,
    });
  } catch {
    result = {
      status: "UNKNOWN",
      errorCode: "DISPATCH_FAILED_UNCERTAIN",
      pause: true,
    };
  }
  await db.$transaction(async (tx) => {
    await tx.outboundWhatsAppMessage.updateMany({
      where: { id: job.id, claimToken: job.claimToken, status: "PROCESSING" },
      data:
        result.status === "SUBMITTED"
          ? {
              status: "SUBMITTED",
              providerMessageId: result.messageId,
              leaseUntil: null,
            }
          : {
              status: result.status,
              errorCode: result.errorCode,
              leaseUntil: null,
            },
    });
    await tx.whatsAppSender.updateMany({
      where: { id: job.senderId, leaseOwner: job.claimToken, OR: [{ provider: "META" }, { sessionOwner: workerId }] },
      data: {
        leaseUntil: null,
        leaseOwner: null,
        ...(result.status !== "SUBMITTED" && result.pause
          ? { enabled: false }
          : {}),
      },
    });
  });
  return true;
}
