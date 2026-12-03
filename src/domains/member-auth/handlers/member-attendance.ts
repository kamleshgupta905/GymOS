import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireMember, sameOrigin } from "../session";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { checkPostgresRateLimit } from "@/lib/middleware/pg-rate-limit";
import { enforceGymWriteEntitlement } from "@/lib/saas/entitlements";
import {
  AttendanceRequestError,
  recordMemberQrAttendance,
} from "@/domains/attendance/services/member-checkin";
const schema = z
  .object({
    qrData: z.string().min(20).max(4096),
    action: z.enum(["checkin", "checkout"]),
    requestId: z.string().uuid(),
  })
  .strict();
export async function POST(request: NextRequest) {
  if (!sameOrigin(request))
    return NextResponse.json(
      { error: "Request origin denied" },
      { status: 403 },
    );
  const identity = await requireMember(request);
  if (identity instanceof NextResponse) return identity;
  const limit = await checkPostgresRateLimit(
    `member:${identity.gymId}:${identity.memberId}`,
    "/api/member/attendance",
    "strict",
  );
  if (!limit.ok)
    return NextResponse.json(
      { error: "Too many scans. Please wait a moment and retry." },
      { status: 429, headers: { "Retry-After": String(limit.resetIn) } },
    );
  const parsed = await parseJsonBody(request, schema);
  if (!parsed.ok) return parsed.response;
  const blocked = await enforceGymWriteEntitlement({
    gymId: identity.gymId,
    method: "POST",
  });
  if (blocked) return blocked;
  try {
    const result = await recordMemberQrAttendance({
      ...parsed.data,
      ...identity,
    });
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    if (e instanceof AttendanceRequestError)
      return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json(
      {
        error:
          "Attendance could not be saved. Retry the scan or ask the front desk.",
      },
      { status: 503 },
    );
  }
}
