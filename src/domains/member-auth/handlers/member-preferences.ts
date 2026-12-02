import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember, sameOrigin } from "@/domains/member-auth/session";
export async function POST(request: NextRequest) {
  if (!sameOrigin(request))
    return NextResponse.json(
      { error: "Request origin denied" },
      { status: 403 },
    );
  const member = await requireMember(request);
  if (member instanceof NextResponse) return member;
  await prisma.$transaction([
    prisma.memberMessagingConsent.upsert({
      where: { gymId_memberId: member },
      create: { ...member, optedIn: false, source: "member_portal_opt_out" },
      update: {
        optedIn: false,
        source: "member_portal_opt_out",
        recordedAt: new Date(),
      },
    }),
    prisma.outboundWhatsAppMessage.updateMany({
      where: { ...member, status: { in: ["PENDING", "SCHEDULED", "PAUSED"] } },
      data: { status: "CANCELLED", errorCode: "MEMBER_OPTED_OUT" },
    }),
  ]);
  return NextResponse.json({ success: true });
}
