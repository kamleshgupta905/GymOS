import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import { parseJsonBody } from "@/lib/security/parse-json-body";
const schema = z.object({
  memberIds: z.array(z.string().min(1)).min(1).max(100),
  title: z.string().min(1).max(100),
  body: z.string().min(1).max(2000),
  dedupeKey: z.string().min(8).max(100),
});
export async function POST(request: NextRequest) {
  const ctx = await requireAuthorizedGymContext(request, { adminOnly: true });
  if (ctx instanceof NextResponse) return ctx;
  const parsed = await parseJsonBody(request, schema);
  if (!parsed.ok) return parsed.response;
  const ids = [...new Set(parsed.data.memberIds)];
  const members = await prisma.member.findMany({
    where: { gymId: ctx.gymId, id: { in: ids }, deletedAt: null },
    select: { id: true },
  });
  if (members.length !== ids.length)
    return NextResponse.json(
      { error: "Some recipients are unavailable" },
      { status: 403 },
    );
  const result = await prisma.memberNotification.createMany({
    data: members.map((m) => ({
      gymId: ctx.gymId,
      memberId: m.id,
      title: parsed.data.title,
      body: parsed.data.body,
      dedupeKey: parsed.data.dedupeKey,
    })),
    skipDuplicates: true,
  });
  return NextResponse.json({ created: result.count });
}
