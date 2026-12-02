import { NextRequest, NextResponse } from "next/server";
import { compare } from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { withDurableRateLimit } from "@/lib/middleware/pg-rate-limit";
import {
  issueMemberToken,
  requireMember,
  sameOrigin,
  setMemberCookie,
} from "@/domains/member-auth/session";
const schema = z.object({
  gymId: z.string().uuid(),
  phone: z.string().min(10).max(20),
  password: z.string().min(1).max(128),
});
export async function GET(request: NextRequest) {
  const member = await requireMember(request);
  return member instanceof NextResponse
    ? member
    : NextResponse.json(member, { headers: { "Cache-Control": "no-store" } });
}
export async function POST(request: NextRequest) {
  if (!sameOrigin(request))
    return NextResponse.json(
      { error: "Request origin denied" },
      { status: 403 },
    );
  const limited = await withDurableRateLimit(request, "strict");
  if (limited) return limited;
  const parsed = await parseJsonBody(request, schema);
  if (!parsed.ok) return parsed.response;
  const member = await prisma.member.findFirst({
    where: {
      gymId: parsed.data.gymId,
      phone: parsed.data.phone.trim(),
      deletedAt: null,
    },
    include: { Identity: true },
  });
  const identity = member?.Identity;
  // Constant-cost dummy comparison avoids a trivial identity-existence timing oracle.
  const valid = await compare(
    parsed.data.password,
    identity?.passwordHash ||
      "$2b$12$6D7B5ID1NyjZwua0WwBPDeqV6l3KNx9ikD1wGj1KZKpa9JPnJga6q",
  );
  if (!identity?.passwordHash || !valid)
    return NextResponse.json(
      { error: "Invalid gym, phone or password" },
      { status: 401 },
    );
  return setMemberCookie(
    NextResponse.json({ success: true }),
    issueMemberToken(identity.memberId, identity.gymId, identity.version),
  );
}
export async function DELETE(request: NextRequest) {
  if (!sameOrigin(request))
    return NextResponse.json(
      { error: "Request origin denied" },
      { status: 403 },
    );
  const member = await requireMember(request);
  if (!(member instanceof NextResponse))
    await prisma.$transaction([
      prisma.memberIdentity.update({
        where: { memberId: member.memberId },
        data: { version: { increment: 1 } },
      }),
      prisma.memberPushDevice.deleteMany({
        where: { memberId: member.memberId, gymId: member.gymId },
      }),
    ]);
  return setMemberCookie(NextResponse.json({ success: true }), "", 0);
}
