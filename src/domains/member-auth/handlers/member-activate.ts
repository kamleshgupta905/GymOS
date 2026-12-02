import { createHash } from "crypto";
import { hash } from "bcryptjs";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { withDurableRateLimit } from "@/lib/middleware/pg-rate-limit";
import { sameOrigin } from "@/domains/member-auth/session";
const schema = z.object({
  token: z.string().length(64),
  password: z.string().min(12).max(128),
});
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
  const tokenHash = createHash("sha256")
    .update(parsed.data.token)
    .digest("hex");
  const passwordHash = await hash(parsed.data.password, 12);
  // Single statement consumes the token once, including under concurrent requests.
  const result = await prisma.memberIdentity.updateMany({
    where: {
      tokenHash,
      tokenExpires: { gt: new Date() },
      Member: { deletedAt: null },
    },
    data: {
      passwordHash,
      tokenHash: null,
      tokenExpires: null,
      version: { increment: 1 },
    },
  });
  return NextResponse.json(
    {
      success: result.count === 1,
      ...(result.count
        ? {}
        : { error: "Activation link is invalid or expired" }),
    },
    { status: result.count ? 200 : 400 },
  );
}
