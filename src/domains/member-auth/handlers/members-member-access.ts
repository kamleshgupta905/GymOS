import { createHash, randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import { parseJsonBody } from "@/lib/security/parse-json-body";
const schema = z.object({ memberId: z.string().min(1).max(100) });
export async function POST(request: NextRequest) {
  const context = await requireAuthorizedGymContext(request, {
    adminOnly: true,
  });
  if (context instanceof NextResponse) return context;
  const parsed = await parseJsonBody(request, schema);
  if (!parsed.ok) return parsed.response;
  const member = await prisma.member.findFirst({
    where: { id: parsed.data.memberId, gymId: context.gymId, deletedAt: null },
    select: { id: true },
  });
  if (!member)
    return NextResponse.json({ error: "Member not found" }, { status: 404 });
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const tokenExpires = new Date(Date.now() + 60 * 60 * 1000);
  await prisma.$transaction(async (tx) => {
    await tx.memberIdentity.upsert({
      where: { memberId: member.id },
      create: {
        memberId: member.id,
        gymId: context.gymId,
        tokenHash,
        tokenExpires,
      },
      update: { tokenHash, tokenExpires, version: { increment: 1 } },
    });
    await tx.auditLog.create({
      data: {
        gymId: context.gymId,
        userId: context.session.user.id,
        action: "MEMBER_ACCESS_ISSUED",
        entityType: "Member",
        entityId: member.id,
      },
    });
  });
  // Fragment stays out of server access logs. Only return once to the authorized operator.
  return NextResponse.json(
    { activationPath: `/member#activate=${token}`, expiresAt: tokenExpires },
    { headers: { "Cache-Control": "no-store" } },
  );
}
