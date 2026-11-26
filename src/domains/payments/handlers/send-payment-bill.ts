/**
 * Modified for GymOS Phase 1: WhatsApp and Email receipt delivery are disabled.
 * Gyms use printable/PDF bills (/dashboard/bills/[id]/print) and in-app notifications.
 */
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { createLogger } from "@/lib/logger";
import { ApiErrors } from "@/lib/api-handler";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import {
  readRequestedGymIdFromRequest,
  resolveGymIdForUser,
} from "@/lib/gym-scope";

const logger = createLogger("api-payments");

/**
 * POST /api/payments/[id]/send-bill
 * Disabled in GymOS (no WhatsApp or outbound email). Preserves tenant check & returns 410.
 */
export async function sendPaymentBillHandler(
  request: NextRequest,
  params: { id: string },
) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;

  try {
    const session = await auth();
    if (!session?.user?.id) {
      return ApiErrors.unauthorized();
    }

    const gymId = await resolveGymIdForUser(
      session.user.id,
      readRequestedGymIdFromRequest(request),
    );
    if (!gymId) {
      return ApiErrors.badRequest("No gym selected or account has no locations.");
    }

    const payment = await prisma.payment.findFirst({
      where: { id: params.id, gymId },
      select: { id: true },
    });
    if (!payment) {
      return ApiErrors.notFound("Payment");
    }

    return NextResponse.json(
      {
        success: false,
        error: "WhatsApp and email receipt delivery are disabled in GymOS. Print or download the PDF receipt from Bills & Receipts.",
        code: "CHANNEL_DISABLED",
      },
      { status: 410 },
    );
  } catch (error) {
    logger.error("[POST /api/payments/[id]/send-bill]", error as Error);
    return ApiErrors.internal("Failed to process bill request");
  }
}
