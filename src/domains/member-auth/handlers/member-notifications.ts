import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireMember, sameOrigin } from "@/domains/member-auth/session";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { isAllowedPushEndpoint } from "@/domains/member-auth/push-endpoint";
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("subscribe"),
    endpoint: z.url().max(2048),
    keys: z.object({
      p256dh: z.string().min(40).max(200),
      auth: z.string().min(16).max(100),
    }),
  }),
  z.object({ action: z.literal("unsubscribe") }),
  z.object({ action: z.literal("read"), id: z.string().min(1) }),
]);
export async function GET(request: NextRequest) {
  const member = await requireMember(request);
  if (member instanceof NextResponse) return member;
  const notifications = await prisma.memberNotification.findMany({
    where: member,
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      title: true,
      body: true,
      createdAt: true,
      readAt: true,
    },
  });
  return NextResponse.json(
    {
      notifications,
      publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null,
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
  const member = await requireMember(request);
  if (member instanceof NextResponse) return member;
  const parsed = await parseJsonBody(request, schema);
  if (!parsed.ok) return parsed.response;
  const d = parsed.data;
  if (d.action === "unsubscribe")
    await prisma.memberPushDevice.deleteMany({ where: member });
  else if (d.action === "read")
    await prisma.memberNotification.updateMany({
      where: { ...member, id: d.id },
      data: { readAt: new Date() },
    });
  else {
    if (!isAllowedPushEndpoint(d.endpoint))
      return NextResponse.json(
        { error: "Unsupported push service" },
        { status: 400 },
      );
    if (!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY)
      return NextResponse.json(
        { error: "Push is not configured; your inbox is still available" },
        { status: 503 },
      );
    const existing = await prisma.memberPushDevice.findUnique({
      where: { endpoint: d.endpoint },
    });
    if (
      existing &&
      (existing.memberId !== member.memberId || existing.gymId !== member.gymId)
    )
      return NextResponse.json(
        { error: "Unsubscribe the previous device account first" },
        { status: 409 },
      );
    if (
      !existing &&
      (await prisma.memberPushDevice.count({ where: member })) >= 10
    )
      return NextResponse.json(
        { error: "Device limit reached" },
        { status: 400 },
      );
    await prisma.memberPushDevice.upsert({
      where: { endpoint: d.endpoint },
      create: { ...member, endpoint: d.endpoint, ...d.keys },
      update: d.keys,
    });
  }
  return NextResponse.json({ success: true });
}
