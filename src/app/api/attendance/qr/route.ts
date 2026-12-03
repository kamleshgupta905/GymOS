import { NextRequest, NextResponse } from 'next/server';
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import { createLogger } from "@/lib/logger";
import { ApiErrors } from "@/lib/api-handler";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import {
  generateAttendanceQrHandler,
  checkInViaQrHandler,
} from "@/domains/attendance/handlers/qr-checkin";
import { getAttendanceQrService } from "@/domains/attendance/adapters";
import { toApiQrCheckInResponse } from "@/domains/attendance/mappers/to-api-qr-checkin";

const logger = createLogger("api-attendance");

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;

  try {
    const context = await requireAuthorizedGymContext(request, { permission: "canViewMembers" });
    if (context instanceof NextResponse) return context;

    const response = await generateAttendanceQrHandler(
      request,
      getAttendanceQrService()
    );
    if (!response.ok) return response;
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    logger.error('Error generating QR code:', error as Error);
    return ApiErrors.internal('Failed to generate QR code');
  }
}

export async function POST(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;

  try {
    const context = await requireAuthorizedGymContext(request, { permission: "canEditMembers" });
    if (context instanceof NextResponse) return context;

    const response = await checkInViaQrHandler(request, getAttendanceQrService());
    if (!response.ok) return response;
    const attendance = await response.json();
    return NextResponse.json(toApiQrCheckInResponse(attendance));
  } catch (error) {
    logger.error('Error recording attendance:', error as Error);
    return ApiErrors.internal('Failed to record attendance');
  }
}
