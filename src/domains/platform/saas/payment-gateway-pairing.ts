import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import QRCode from "qrcode";
import { requireSuperAdminApi } from "@/lib/saas/super-admin-auth";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { sameOrigin } from "@/domains/member-auth/session";
import { getYoupiAndroidPairing } from "@/lib/saas/youpi-pg/provider";
import { prisma } from "@/lib/prisma";

const schema = z
  .object({ acknowledgeBankNotifications: z.literal(true) })
  .strict();
export async function pairPaymentGatewayPhoneHandler(request: NextRequest) {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;
  if (!sameOrigin(request))
    return NextResponse.json(
      { error: "Request origin denied" },
      { status: 403 },
    );
  const limited = withRateLimit(request, "strict");
  if (limited) return limited;
  const parsed = await parseJsonBody(request, schema);
  if (!parsed.ok) return parsed.response;
  try {
    const pairing = await getYoupiAndroidPairing();
    const qrImage = await QRCode.toDataURL(pairing.payload, {
      width: 600,
      margin: 4,
    });
    await prisma.auditLog.create({
      data: {
        userId: actor.userId,
        action: "PAYMENT_GATEWAY_PAIRING_QR",
        entityType: "PaymentGateway",
        details: { acknowledgedBankNotifications: true },
      },
    });
    return NextResponse.json(
      {
        qrImage,
        expiresAt: pairing.expiresAt,
        downloadUrl: pairing.downloadUrl,
      },
      { headers: { "Cache-Control": "no-store", Pragma: "no-cache" } },
    );
  } catch {
    return NextResponse.json(
      {
        error:
          "The phone pairing QR could not be loaded. Check the payment gateway administrator connection and try again.",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
