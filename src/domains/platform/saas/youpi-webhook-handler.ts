import { NextRequest, NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import {
  processYoupiPgLiveWebhook,
  processYoupiPgSandboxWebhook,
} from "@/lib/saas/payment-orders";
import { processYoupiMemberWebhook } from "@/lib/payments/youpi-transactions";
import {
  SaasPaymentProviderConfigError,
  SaasPaymentProviderError,
} from "@/lib/saas/payment-provider";
import {
  getYoupiPgPublicLiveStatus,
  getYoupiPgPublicSandboxStatus,
} from "@/lib/saas/youpi-pg/config";
import { YOUPI_MAX_WEBHOOK_BYTES } from "@/lib/saas/youpi-pg/provider";

const logger = createLogger("youpi-pg-webhook");

export async function youpiPgWebhookPostHandler(request: NextRequest) {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len > YOUPI_MAX_WEBHOOK_BYTES) {
      return NextResponse.json(
        {
          success: false,
          error: "Webhook payload too large",
          code: "WEBHOOK_PAYLOAD_TOO_LARGE",
        },
        { status: 413 },
      );
    }
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json(
      { success: false, error: "Unable to read request body", code: "INVALID_BODY" },
      { status: 400 },
    );
  }

  if (Buffer.byteLength(rawBody, "utf8") > YOUPI_MAX_WEBHOOK_BYTES) {
    return NextResponse.json(
      {
        success: false,
        error: "Webhook payload too large",
        code: "WEBHOOK_PAYLOAD_TOO_LARGE",
      },
      { status: 413 },
    );
  }

  const headers: Record<string, string | undefined> = {
    "x-gateway-signature": request.headers.get("x-gateway-signature") ?? undefined,
    "x-gateway-signature-v2": request.headers.get("x-gateway-signature-v2") ?? undefined,
    "x-gateway-timestamp": request.headers.get("x-gateway-timestamp") ?? undefined,
    "x-gateway-delivery-id": request.headers.get("x-gateway-delivery-id") ?? undefined,
    "x-gateway-event": request.headers.get("x-gateway-event") ?? undefined,
  };

  try {
    const liveEnabled = getYoupiPgPublicLiveStatus().liveEnabled;
    const sandboxEnabled = getYoupiPgPublicSandboxStatus().sandboxEnabled;

    if (liveEnabled && !sandboxEnabled) {
      const result = await processYoupiPgLiveWebhook({ rawBody, headers });
      return NextResponse.json({ success: true, ...result }, { status: 200 });
    }

    if (liveEnabled && sandboxEnabled) {
      try {
        const result = await processYoupiPgLiveWebhook({ rawBody, headers });
        return NextResponse.json({ success: true, ...result }, { status: 200 });
      } catch (liveErr) {
        if (
          liveErr instanceof SaasPaymentProviderError &&
          (liveErr.code === "INVALID_WEBHOOK_SIGNATURE_V2" ||
            liveErr.code === "SANDBOX_MODE_MISMATCH")
        ) {
          const fallback = await processYoupiPgSandboxWebhook({ rawBody, headers });
          return NextResponse.json({ success: true, ...fallback }, { status: 200 });
        }
        throw liveErr;
      }
    }

    const result = await processYoupiPgSandboxWebhook({ rawBody, headers });
    return NextResponse.json({ success: true, ...result }, { status: 200 });
  } catch (err) {
    if (err instanceof SaasPaymentProviderConfigError) {
      return NextResponse.json(
        { success: false, error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    if (err instanceof SaasPaymentProviderError) {
      if (err.code === "UNKNOWN_ORDER") {
        const memberResult = await processYoupiMemberWebhook(rawBody, request.headers);
        if (memberResult.statusCode !== 404) {
          return NextResponse.json(memberResult.body, { status: memberResult.statusCode });
        }
      }
      logger.warn("YouPI-PG webhook rejected", { code: err.code });
      return NextResponse.json(
        { success: false, error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    logger.error(
      "YouPI-PG webhook failed closed due to internal error",
      err instanceof Error ? err : undefined,
    );
    return NextResponse.json(
      {
        success: false,
        error: "Webhook processing unavailable",
        code: "WEBHOOK_PROCESSING_UNAVAILABLE",
      },
      { status: 500 },
    );
  }
}
