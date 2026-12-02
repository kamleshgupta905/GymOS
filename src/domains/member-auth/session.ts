import { createHmac, timingSafeEqual } from "crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

const TTL = 7 * 24 * 60 * 60;
function secret() {
  const value =
    process.env.MEMBER_SESSION_SECRET || process.env.NEXTAUTH_SECRET;
  if (!value || value.length < 32)
    throw new Error("Member authentication is not configured");
  return value;
}
export function issueMemberToken(
  memberId: string,
  gymId: string,
  version: number,
) {
  const payload = Buffer.from(
    JSON.stringify({
      memberId,
      gymId,
      version,
      exp: Math.floor(Date.now() / 1000) + TTL,
    }),
  ).toString("base64url");
  return `${payload}.${createHmac("sha256", secret()).update(payload).digest("base64url")}`;
}
export function readMemberToken(token: string) {
  try {
    const [payload, signature, extra] = token.split(".");
    if (!payload || !signature || extra) return null;
    const expected = createHmac("sha256", secret()).update(payload).digest();
    const actual = Buffer.from(signature, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      return null;
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (
      typeof claims.memberId !== "string" ||
      typeof claims.gymId !== "string" ||
      !Number.isSafeInteger(claims.version) ||
      !Number.isSafeInteger(claims.exp) ||
      claims.exp <= Date.now() / 1000
    )
      return null;
    return claims as {
      memberId: string;
      gymId: string;
      version: number;
      exp: number;
    };
  } catch {
    return null;
  }
}
export async function requireMember(request: NextRequest) {
  const token = request.cookies.get("gymos_member")?.value;
  const claims = token ? readMemberToken(token) : null;
  if (!claims)
    return NextResponse.json(
      { error: "Sign in to GymOS Member" },
      { status: 401 },
    );
  const identity = await prisma.memberIdentity.findFirst({
    where: {
      memberId: claims.memberId,
      gymId: claims.gymId,
      version: claims.version,
      Member: { deletedAt: null },
    },
    select: { memberId: true, gymId: true },
  });
  if (!identity)
    return NextResponse.json({ error: "Session expired" }, { status: 401 });
  return identity;
}
export function setMemberCookie(
  response: NextResponse,
  token: string,
  maxAge = TTL,
) {
  response.cookies.set("gymos_member", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge,
    path: "/",
  });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
export function sameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin || origin === request.nextUrl.origin) return true;
  // Reverse proxies may expose an internal HTTP URL. Only trust the configured
  // application origin, never arbitrary forwarded headers supplied by a client.
  try {
    return origin === new URL(process.env.NEXTAUTH_URL || "").origin;
  } catch {
    return false;
  }
}
