import { NextRequest, NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import { processPaylumaLiveWebhook } from "@/lib/saas/payment-orders";
import { processPaylumaMemberWebhook } from "@/lib/payments/youpi-transactions";
import {
  SaasPaymentProviderConfigError,
  SaasPaymentProviderError,
} from "@/lib/saas/payment-provider";
import { YOUPI_MAX_WEBHOOK_BYTES } from "@/lib/saas/youpi-pg/provider";

const logger = createLogger("payluma-webhook");

export async function paylumaWebhookPostHandler(request: NextRequest) {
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
    "payluma-signature": request.headers.get("payluma-signature") ?? undefined,
    "payluma-event": request.headers.get("payluma-event") ?? undefined,
  };

  try {
    const result = await processPaylumaLiveWebhook({ rawBody, headers });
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
        const memberRes = await processPaylumaMemberWebhook(rawBody, request.headers);
        if (memberRes.statusCode !== 404) {
          return NextResponse.json(memberRes.body, { status: memberRes.statusCode });
        }
      }
      logger.warn("Payluma webhook rejected", { code: err.code });
      return NextResponse.json(
        { success: false, error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    logger.error(
      "Payluma webhook failed closed due to internal error",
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
