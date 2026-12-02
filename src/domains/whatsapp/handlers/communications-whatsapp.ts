import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { encryptToken } from "@/domains/whatsapp/crypto";
import { enqueueWhatsApp } from "@/domains/whatsapp/queue";
import { clickToChat } from "@/domains/whatsapp/provider";
import { sameOrigin } from "@/domains/member-auth/session";
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("configure"),
    phoneNumberId: z.string().regex(/^\d{5,30}$/),
    accessToken: z.string().min(20).max(4096),
    approveCharges: z.literal(true),
  }),
  z.object({
    action: z.literal("consent"),
    memberId: z.string().min(1),
    optedIn: z.boolean(),
    source: z.string().min(5).max(200),
  }),
  z.object({
    action: z.literal("queue"),
    memberId: z.string().min(1),
    templateId: z.string().min(1),
    parameters: z.array(z.string().max(1000)).max(20),
    idempotencyKey: z.string().min(8).max(100),
    scheduledAt: z.iso.datetime().optional(),
    expiresAt: z.iso.datetime(),
  }),
  z.object({
    action: z.literal("manual"),
    memberId: z.string().min(1),
    message: z.string().min(1).max(4000),
  }),
  z.object({
    action: z.literal("control"),
    command: z.enum(["pause", "resume", "disconnect", "cancel"]),
    messageId: z.string().optional(),
  }),
]);
export async function GET(request: NextRequest) {
  const context = await requireAuthorizedGymContext(request, {
    adminOnly: true,
  });
  if (context instanceof NextResponse) return context;
  const gymId = context.gymId;
  const [connection, messages, templates, consents, worker] = await Promise.all(
    [
      prisma.whatsAppConnection.findUnique({
        where: { gymId },
        select: {
          enabled: true,
          chargesApproved: true,
          timezone: true,
          Sender: { select: { enabled: true, phoneNumberId: true } },
        },
      }),
      prisma.outboundWhatsAppMessage.findMany({
        where: { gymId },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          memberId: true,
          status: true,
          templateName: true,
          scheduledAt: true,
          errorCode: true,
        },
      }),
      prisma.whatsAppTemplate.findMany({
        where: { gymId },
        select: {
          id: true,
          name: true,
          body: true,
          isApproved: true,
          metaTemplateName: true,
        },
      }),
      prisma.memberMessagingConsent.findMany({
        where: { gymId },
        select: { memberId: true, optedIn: true, source: true },
      }),
      prisma.workerHeartbeat.findFirst({
        orderBy: { lastSeenAt: "desc" },
        select: { lastSeenAt: true },
      }),
    ],
  );
  const quota = await prisma.$queryRaw<
    Array<{ used: number }>
  >`SELECT used FROM "WhatsAppDailyQuota" WHERE "scopeKey" = ${`gym:${gymId}`} AND day = (NOW() AT TIME ZONE ${connection?.timezone || "Asia/Kolkata"})::date`;
  const senderQuota = await prisma.$queryRaw<Array<{ used: number }>>`
    SELECT q.used FROM "WhatsAppDailyQuota" q JOIN "WhatsAppConnection" c
      ON q."scopeKey" = 'sender:' || c."senderId"
    WHERE c."gymId" = ${gymId}::uuid AND q.day = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`;
  return NextResponse.json(
    {
      connection,
      messages,
      templates,
      consents,
      used: quota[0]?.used || 0,
      maximum: 45,
      remaining: Math.min(45 - (quota[0]?.used || 0), 45 - (senderQuota[0]?.used || 0)),
      sharedSenderUsed: senderQuota[0]?.used || 0,
      workerLastSeenAt: worker?.lastSeenAt || null,
      experimentalQrAvailable: false,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
export async function POST(request: NextRequest) {
  if (!sameOrigin(request))
    return NextResponse.json(
      { error: "Request origin denied" },
      { status: 403 },
    );
  const context = await requireAuthorizedGymContext(request, {
    adminOnly: true,
  });
  if (context instanceof NextResponse) return context;
  const parsed = await parseJsonBody(request, schema);
  if (!parsed.ok) return parsed.response;
  const data = parsed.data;
  const gymId = context.gymId;
  try {
    const gym = await prisma.gym.findUniqueOrThrow({
      where: { id: gymId },
      select: { accountId: true },
    });
    let result: unknown = { success: true };
    if (data.action === "configure") {
      const encryptedToken = encryptToken(data.accessToken);
      await prisma.$transaction(async (tx) => {
        const existing = await tx.whatsAppSender.findUnique({
          where: { phoneNumberId: data.phoneNumberId },
        });
        if (existing && existing.accountId !== gym.accountId)
          throw new Error(
            "Sending identity is already assigned to another business",
          );
        // Only an account owner/admin reaches this endpoint. Shared branches use one sender lock/quota.
        const sender = await tx.whatsAppSender.upsert({
          where: { phoneNumberId: data.phoneNumberId },
          create: {
            accountId: gym.accountId,
            phoneNumberId: data.phoneNumberId,
            encryptedToken,
            enabled: true,
          },
          update: { encryptedToken, enabled: true },
        });
        const old = await tx.whatsAppConnection.findUnique({
          where: { gymId },
        });
        if (old && old.senderId !== sender.id)
          throw new Error(
            "Changing a sending identity requires an operator migration to preserve message history",
          );
        await tx.whatsAppConnection.upsert({
          where: { gymId },
          create: {
            gymId,
            accountId: gym.accountId,
            senderId: sender.id,
            enabled: true,
            chargesApproved: true,
          },
          update: { enabled: true, chargesApproved: true },
        });
      });
    } else if (data.action === "consent") {
      if (
        !(await prisma.member.findFirst({
          where: { id: data.memberId, gymId, deletedAt: null },
        }))
      )
        throw new Error("Member not found");
      await prisma.memberMessagingConsent.upsert({
        where: { gymId_memberId: { gymId, memberId: data.memberId } },
        create: {
          gymId,
          memberId: data.memberId,
          optedIn: data.optedIn,
          source: data.source,
        },
        update: {
          optedIn: data.optedIn,
          source: data.source,
          recordedAt: new Date(),
        },
      });
      if (!data.optedIn)
        await prisma.outboundWhatsAppMessage.updateMany({
          where: {
            gymId,
            memberId: data.memberId,
            status: { in: ["PENDING", "SCHEDULED", "PAUSED"] },
          },
          data: { status: "CANCELLED", errorCode: "OPTED_OUT" },
        });
    } else if (data.action === "manual") {
      const member = await prisma.member.findFirst({
        where: { id: data.memberId, gymId, deletedAt: null },
        select: { phone: true },
      });
      if (!member) throw new Error("Member not found");
      result = { url: clickToChat(member.phone, data.message) };
    } else if (data.action === "queue") {
      const message = await enqueueWhatsApp({
        ...data,
        gymId,
        scheduledAt: data.scheduledAt ? new Date(data.scheduledAt) : undefined,
        expiresAt: new Date(data.expiresAt),
      });
      result = { id: message.id, status: message.status };
    } else {
      if (data.command === "cancel") {
        if (!data.messageId) throw new Error("Select a message");
        await prisma.outboundWhatsAppMessage.updateMany({
          where: {
            id: data.messageId,
            gymId,
            status: { in: ["PENDING", "SCHEDULED", "PAUSED"] },
          },
          data: { status: "CANCELLED" },
        });
      } else if (data.command === "disconnect") {
        await prisma.$transaction([
          prisma.whatsAppConnection.updateMany({
            where: { gymId },
            data: { enabled: false, chargesApproved: false },
          }),
          prisma.outboundWhatsAppMessage.updateMany({
            where: {
              gymId,
              status: { in: ["PENDING", "SCHEDULED", "PAUSED"] },
            },
            data: { status: "CANCELLED" },
          }),
        ]);
        // Shared sender credentials remain encrypted until every branch disconnects.
        const connection = await prisma.whatsAppConnection.findUnique({
          where: { gymId },
        });
        if (
          connection &&
          !(await prisma.whatsAppConnection.count({
            where: { senderId: connection.senderId, enabled: true },
          }))
        )
          await prisma.whatsAppSender.update({
            where: { id: connection.senderId },
            data: { enabled: false, encryptedToken: "" },
          });
      } else {
        await prisma.whatsAppConnection.updateMany({
          where: { gymId },
          data: { enabled: data.command === "resume" },
        });
      }
    }
    await prisma.auditLog.create({
      data: {
        gymId,
        userId: context.session.user.id,
        action: `WHATSAPP_${data.action.toUpperCase()}`,
        entityType: "WhatsAppConnection",
        entityId: gymId,
      },
    });
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Communication request failed",
      },
      { status: 400 },
    );
  }
}
