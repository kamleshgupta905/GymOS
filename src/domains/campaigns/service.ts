import { randomUUID } from "crypto";
import { MemberStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { todayIST, addDaysIST } from "@/lib/date-only";

export type CampaignSegment =
  | "expiring_this_week"
  | "overdue"
  | "lapsed_30d"
  | "all_active";

export type CampaignProbeResult = {
  segment: CampaignSegment;
  audienceCount: number;
  sample: Array<{ id: string; name: string; phone: string | null }>;
  analytics: {
    withPhone: number;
    activeMembers: number;
    expiringIn7Days: number;
    overdueCount: number;
  };
};

async function membersForSegment(gymId: string, segment: CampaignSegment) {
  const today = todayIST();
  const in7 = addDaysIST(today, 7);
  const thirtyAgo = addDaysIST(today, -30);

  switch (segment) {
    case "expiring_this_week":
      return prisma.member.findMany({
        where: {
          gymId,
          status: MemberStatus.ACTIVE,
          nextRenewalDate: { gte: today, lte: in7 },
        },
        select: {
          id: true,
          name: true,
          phone: true,
          status: true,
          nextRenewalDate: true,
        },
        take: 5000,
      });
    case "overdue":
      return prisma.member.findMany({
        where: {
          gymId,
          status: { in: [MemberStatus.ACTIVE, MemberStatus.EXPIRED] },
          nextRenewalDate: { lte: today, gte: thirtyAgo },
        },
        select: {
          id: true,
          name: true,
          phone: true,
          status: true,
          nextRenewalDate: true,
        },
        take: 5000,
      });
    case "lapsed_30d":
      return prisma.member.findMany({
        where: {
          gymId,
          status: MemberStatus.EXPIRED,
          nextRenewalDate: { lt: thirtyAgo },
        },
        select: {
          id: true,
          name: true,
          phone: true,
          status: true,
          nextRenewalDate: true,
        },
        take: 5000,
      });
    case "all_active":
    default:
      return prisma.member.findMany({
        where: { gymId, status: MemberStatus.ACTIVE },
        select: {
          id: true,
          name: true,
          phone: true,
          status: true,
          nextRenewalDate: true,
        },
        take: 5000,
      });
  }
}

export async function probeCampaignAudience(
  gymId: string,
  segment: CampaignSegment,
): Promise<CampaignProbeResult> {
  const members = await membersForSegment(gymId, segment);
  const withPhone = members.filter((m) => m.phone?.trim()).length;
  const today = todayIST();
  const in7 = addDaysIST(today, 7);

  const [activeMembers, expiringIn7Days, overdueCount] = await Promise.all([
    prisma.member.count({ where: { gymId, status: MemberStatus.ACTIVE } }),
    prisma.member.count({
      where: {
        gymId,
        status: MemberStatus.ACTIVE,
        nextRenewalDate: { gte: today, lte: in7 },
      },
    }),
    prisma.member.count({
      where: {
        gymId,
        status: { in: [MemberStatus.ACTIVE, MemberStatus.EXPIRED] },
        nextRenewalDate: { lte: today },
      },
    }),
  ]);

  return {
    segment,
    audienceCount: members.length,
    sample: members
      .slice(0, 8)
      .map((m) => ({ id: m.id, name: m.name, phone: m.phone })),
    analytics: { withPhone, activeMembers, expiringIn7Days, overdueCount },
  };
}

export async function createCampaignDraft(input: {
  gymId: string;
  name: string;
  message: string;
  segment: CampaignSegment;
  templateId?: string;
  analytics: CampaignProbeResult;
}) {
  return prisma.whatsAppCampaign.create({
    data: {
      gymId: input.gymId,
      name: input.name,
      message: input.message,
      segment: { type: input.segment },
      analytics: input.analytics,
      templateId: input.templateId,
      recipientCount: input.analytics.audienceCount,
      status: "DRAFT",
    },
  });
}

export async function queueCampaignSend(gymId: string, campaignId: string) {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "WhatsAppCampaign" WHERE id = ${campaignId} AND "gymId" = ${gymId}::uuid FOR UPDATE`;
      const campaign = await tx.whatsAppCampaign.findFirst({
        where: { id: campaignId, gymId },
      });
      if (!campaign) throw new Error("Campaign not found");
      if (campaign.status === "QUEUED") return campaign;
      if (campaign.status !== "DRAFT")
        throw new Error("Only drafts can be queued");
      const connection = await tx.whatsAppConnection.findUnique({
        where: { gymId },
      });
      if (!connection?.enabled || !connection.chargesApproved)
        throw new Error("Configure and approve official API messaging first");
      const template = campaign.templateId
        ? await tx.whatsAppTemplate.findFirst({
            where: { id: campaign.templateId, gymId, isApproved: true },
          })
        : null;
      if (!template?.metaTemplateName)
        throw new Error("Select an approved Meta template");
      const payload = campaign.payload as { parameters?: string[] } | null;
      const parameters = payload?.parameters || [];
      if (
        !Array.isArray(parameters) ||
        !parameters.every((p) => typeof p === "string")
      )
        throw new Error("Invalid template parameters");
      if (/\{\{/.test(template.body) && !parameters.length)
        throw new Error("Configure template parameters first");
      const segment =
        (campaign.segment as { type?: CampaignSegment } | null)?.type ||
        "all_active";
      const candidates = await membersForSegment(gymId, segment);
      const consent = await tx.memberMessagingConsent.findMany({
        where: {
          gymId,
          optedIn: true,
          memberId: { in: candidates.map((m) => m.id) },
        },
        select: { memberId: true },
      });
      const members = await tx.member.findMany({
        where: {
          gymId,
          id: { in: consent.map((c) => c.memberId) },
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!members.length)
        throw new Error("No opted-in recipients in this segment");
      await tx.outboundWhatsAppMessage.createMany({
        data: members.map((m) => ({
          id: randomUUID(),
          gymId,
          memberId: m.id,
          campaignId,
          idempotencyKey: `campaign:${campaignId}:${m.id}`,
          templateName: template.metaTemplateName!,
          parameters,
          expiresAt: new Date(Date.now() + 7 * 86400000),
        })),
        skipDuplicates: true,
      });
      return tx.whatsAppCampaign.update({
        where: { id: campaignId },
        data: { status: "QUEUED", recipientCount: members.length },
      });
    },
    { timeout: 20000 },
  );
}
