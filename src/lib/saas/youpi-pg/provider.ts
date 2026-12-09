import crypto from "node:crypto";
import https from "node:https";
import { z } from "zod";
import {
  SaasPaymentProviderError,
  type CreateProviderOrderInput,
  type CreateProviderOrderResult,
  type NormalizedProviderWebhookEvent,
  type SaasPaymentProviderAdapter,
  type VerifiedProviderWebhookEvent,
  type VerifyProviderWebhookInput,
} from "../payment-provider";
import {
  assertYoupiPgLiveConfig,
  assertYoupiPgSandboxConfig,
  resolveAndValidatePinnedSandboxAddress,
  type DnsAddressRecord,
  type DnsLookupAllFn,
  type YoupiPgEnvOverride,
  type YoupiPgLiveConfig,
  type YoupiPgLiveEnvOverride,
  type YoupiPgSandboxConfig,
} from "./config";

export const YOUPI_MAX_WEBHOOK_BYTES = 64 * 1024;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const HEX_SHA256_RE = /^sha256=([0-9a-f]{64})$/i;
const RUPEES_STRING_RE = /^\d+(?:\.\d{1,2})?$/;

const ALLOWED_PROVIDER_METHODS = new Set([
  "UPI",
  "MANUAL_UPI",
  "COD",
  "CASH_COUNTER",
  "CARD_COUNTER",
]);

const createSessionResponseSchema = z
  .object({
    paymentId: z.string().trim().min(1).max(160),
    orderId: z.string().trim().min(1).max(160),
    merchantId: z.string().trim().min(1).max(160).optional(),
    amount: z.string().trim().regex(RUPEES_STRING_RE).optional(),
    amountPaise: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]),
    currency: z.string().trim().refine((v) => v.toUpperCase() === "INR", {
      message: "Currency must explicitly be INR",
    }),
    status: z.string().trim().min(1).max(64),
    checkoutUrl: z.string().trim().url().max(1024).optional().nullable(),
    queuePosition: z.number().int().min(0).optional(),
  })
  .passthrough();

const COERCE_POSITIVE_PAISE = z
  .union([
    z.number().int().positive(),
    z
      .string()
      .trim()
      .regex(/^\d+$/)
      .transform((v) => Number(v)),
  ])
  .refine((v) => Number.isSafeInteger(v) && v > 0, {
    message: "amountPaise must be a positive safe integer",
  });

const youpiWebhookPayloadSchema = z
  .object({
    event: z.string().trim().min(1).max(64),
    settlementState: z.string().trim().min(1).max(64).optional(),
    deliveryId: z.string().trim().min(1).max(160),
    timestamp: z.union([z.number().finite(), z.string().regex(/^\d{10,16}$/)]),
    merchantId: z.string().trim().min(1).max(160).optional(),
    paymentId: z.string().trim().min(1).max(160),
    orderId: z.string().trim().min(1).max(160),
    attemptId: z.string().trim().min(1).max(160).optional(),
    amount: z.string().trim().regex(RUPEES_STRING_RE).optional(),
    amountPaise: COERCE_POSITIVE_PAISE,
    currency: z.string().trim().refine((v) => v.toUpperCase() === "INR", {
      message: "Currency must explicitly be INR",
    }),
    method: z.string().trim().refine(
      (v) => ALLOWED_PROVIDER_METHODS.has(v.toUpperCase()),
      { message: "Unsupported payment method" },
    ),
    utr: z.string().trim().max(64).optional().nullable(),
    verificationTag: z.string().trim().max(64).optional(),
    verificationLevel: z.number().int().min(0).max(10).optional(),
    completedAt: z.string().trim().max(64).optional().nullable(),
  })
  .passthrough();

const paymentStatusResponseSchema = z
  .object({
    paymentId: z.string().trim().min(1).max(160),
    orderId: z.string().trim().min(1).max(160),
    amount: z.string().trim().regex(RUPEES_STRING_RE).optional(),
    amountPaise: COERCE_POSITIVE_PAISE,
    currency: z.string().trim().refine((v) => v.toUpperCase() === "INR", {
      message: "Currency must explicitly be INR",
    }),
    status: z.string().trim().min(1).max(64),
    settlementState: z.string().trim().min(1).max(64).optional(),
    method: z.string().trim().max(64).optional(),
    utr: z.string().trim().max(64).optional().nullable(),
    completedAt: z.string().trim().max(64).optional().nullable(),
  })
  .passthrough();

export type SandboxHttpTransport = (params: {
  endpointUrl: string;
  pinnedAddress: DnsAddressRecord;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}) => Promise<{ status: number; rawText: string }>;

export function parseRupeesStringToPaise(raw: string): number {
  const trimmed = raw.trim();
  if (!RUPEES_STRING_RE.test(trimmed)) {
    throw new SaasPaymentProviderError(
      "INVALID_AMOUNT_FORMAT",
      "Amount string must be a positive decimal with up to 2 decimal places",
      400,
    );
  }
  const [wholePart, fracPart = ""] = trimmed.split(".");
  const whole = Number(wholePart);
  const paiseFraction = Number(fracPart.padEnd(2, "0"));
  const total = whole * 100 + paiseFraction;
  if (!Number.isSafeInteger(total) || total <= 0) {
    throw new SaasPaymentProviderError(
      "INVALID_AMOUNT_RANGE",
      "Amount in paise must be a positive safe integer",
      400,
    );
  }
  return total;
}

export function invokePinnedDnsLookup(
  pinnedAddress: DnsAddressRecord,
  options: unknown,
  callback: (...args: unknown[]) => void,
): void {
  const wantsAll =
    typeof options === "object" &&
    options !== null &&
    "all" in options &&
    Boolean((options as { all?: unknown }).all);

  if (wantsAll) {
    callback(null, [
      {
        address: pinnedAddress.address,
        family: pinnedAddress.family,
      },
    ]);
    return;
  }

  callback(null, pinnedAddress.address, pinnedAddress.family);
}

export async function defaultPinnedHttpsRequest(params: {
  method: "GET" | "POST";
  endpointUrl: string;
  pinnedAddress: DnsAddressRecord;
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
  maxResponseBytes?: number;
}): Promise<{ status: number; rawText: string }> {
  const parsed = new URL(params.endpointUrl);
  const bodyStr = params.body ?? "";
  const reqHeaders: Record<string, string> = {
    ...params.headers,
    Host: parsed.host,
  };
  if (params.method === "POST") {
    reqHeaders["Content-Length"] = String(Buffer.byteLength(bodyStr, "utf8"));
  }

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: "https:",
        hostname: parsed.hostname,
        port: parsed.port ? Number(parsed.port) : 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: params.method,
        servername: parsed.hostname,
        headers: reqHeaders,
        lookup: (_hostname, options, callback) => {
          invokePinnedDnsLookup(
            params.pinnedAddress,
            options,
            callback as unknown as (...args: unknown[]) => void,
          );
        },
        timeout: params.timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          reject(
            new SaasPaymentProviderError(
              "PROVIDER_REDIRECT_BLOCKED",
              "Redirects are prohibited for outbound sandbox requests",
              502,
            ),
          );
          return;
        }
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        res.on("data", (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > (params.maxResponseBytes ?? YOUPI_MAX_WEBHOOK_BYTES)) {
            req.destroy(
              new SaasPaymentProviderError(
                "PROVIDER_RESPONSE_TOO_LARGE",
                "YouPI-PG sandbox response exceeded maximum size",
                502,
              ),
            );
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          resolve({
            status,
            rawText: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );

    req.on("timeout", () => {
      req.destroy(
        new SaasPaymentProviderError(
          "PROVIDER_TIMEOUT",
          "YouPI-PG sandbox request timed out",
          504,
        ),
      );
    });
    req.on("error", (err) => reject(err));
    if (params.method === "POST") {
      req.write(bodyStr);
    }
    req.end();
  });
}

async function defaultPinnedHttpsPost(params: {
  endpointUrl: string;
  pinnedAddress: DnsAddressRecord;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}): Promise<{ status: number; rawText: string }> {
  return defaultPinnedHttpsRequest({ ...params, method: "POST" });
}

/** Platform administrators only: never call this helper from tenant billing routes. */
export async function getYoupiAndroidPairing() {
  const cfg = assertYoupiPgLiveConfig();
  const adminToken = process.env.YOUPI_ADMIN_TOKEN?.trim();
  if (!adminToken) throw new SaasPaymentProviderError("GATEWAY_SETUP_UNAVAILABLE", "Payment gateway administrator access is not configured.", 503);
  const pinnedAddress = await resolveAndValidatePinnedSandboxAddress(new URL(cfg.baseUrl).hostname);
  const response = await defaultPinnedHttpsRequest({ method: "GET", endpointUrl: `${cfg.baseUrl}/api/v1/admin/sms-gateway/pair-qr?merchantId=${encodeURIComponent(cfg.merchantId)}`, pinnedAddress, headers: { Authorization: `Bearer ${adminToken}` }, timeoutMs: 6000, maxResponseBytes: 1024 * 1024 });
  if (response.status !== 200) throw new SaasPaymentProviderError("GATEWAY_SETUP_UNAVAILABLE", "The gateway could not issue a phone pairing QR. Please check its administrator connection.", 503);
  const data = z.object({ pairingPayload: z.string().max(8192), expiresAt: z.number().int() }).parse(JSON.parse(response.rawText));
  const payload = z.object({ type:z.literal("YOUPI_SMS_GATEWAY_PAIR"), version:z.literal("v1"), merchantId:z.string(), enrollmentToken:z.string().min(20), sessionId:z.string() }).parse(JSON.parse(data.pairingPayload));
  if (payload.merchantId !== cfg.merchantId) throw new Error("Gateway merchant mismatch");
  // Use the validated public HTTPS origin, including behind a reverse proxy.
  const expiresAt = Math.min(data.expiresAt, Date.now() + 600000);
  if (expiresAt <= Date.now()) throw new Error("Pairing QR expired");
  return { payload: JSON.stringify({ ...payload, token:payload.enrollmentToken, serverUrl:cfg.baseUrl, gatewayUrl:cfg.baseUrl, apiBaseUrl:cfg.baseUrl, expiresAt }), expiresAt, downloadUrl:`${cfg.baseUrl}/api/v1/admin/sms-gateway/download-apk` };
}

export type YoupiPaymentAvailability = {
  provider?: "YOUPI_PG" | "PAYLUMA";
  mode?: string;
  state: "READY" | "VERIFICATION_OFFLINE" | "UNREACHABLE" | "NOT_CONFIGURED";
  available: boolean;
  message: string;
};

/** Configuration alone is not proof that bank payment verification is online. */
export async function getYoupiPaymentAvailability(options?: {
  envOverride?: YoupiPgLiveEnvOverride;
  dnsLookupImpl?: DnsLookupAllFn;
  transport?: typeof defaultPinnedHttpsRequest;
}): Promise<YoupiPaymentAvailability> {
  let cfg: YoupiPgLiveConfig;
  try { cfg = assertYoupiPgLiveConfig(options?.envOverride); }
  catch { return { provider: "YOUPI_PG", state: "NOT_CONFIGURED", available: false, message: "UPI payments are not configured yet. Please contact GymOS support." }; }
  try {
    const pinnedAddress = await resolveAndValidatePinnedSandboxAddress(new URL(cfg.baseUrl).hostname, options?.dnsLookupImpl);
    const response = await (options?.transport ?? defaultPinnedHttpsRequest)({ method: "GET", endpointUrl: `${cfg.baseUrl}/api/v1/checkout/server-health?merchantId=${encodeURIComponent(cfg.merchantId)}`, pinnedAddress, headers: { Accept: "application/json" }, timeoutMs: 4000 });
    if (response.status !== 200 || Buffer.byteLength(response.rawText, "utf8") > YOUPI_MAX_WEBHOOK_BYTES) throw new Error("Unavailable");
    const health = z.object({ smsHealthy: z.boolean(), isFalseNarrative: z.boolean().optional() }).parse(JSON.parse(response.rawText));
    if (health.smsHealthy && health.isFalseNarrative !== true) return { provider: "YOUPI_PG", state: "READY", available: true, message: "UPI payments are available." };
    return { provider: "YOUPI_PG", state: "VERIFICATION_OFFLINE", available: false, message: "UPI payments are paused because bank payment verification is disconnected. Please contact GymOS support. Checkout will resume automatically when the connection is restored." };
  } catch { return { provider: "YOUPI_PG", state: "UNREACHABLE", available: false, message: "UPI checkout is temporarily unavailable. Please try again shortly or contact GymOS support." }; }
}

function verifySha256Signature(
  secret: string,
  signedMessage: string,
  headerValue: string | undefined,
): boolean {
  if (!headerValue) return false;
  const match = HEX_SHA256_RE.exec(headerValue.trim());
  if (!match) return false;
  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(signedMessage, "utf8")
    .digest("hex");
  const actualBuf = Buffer.from(match[1].toLowerCase(), "hex");
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function getHeaderCaseInsensitive(
  headers: Record<string, string | undefined>,
  targetName: string,
): string | undefined {
  const lower = targetName.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

function mapYoupiEvent(
  eventName: string,
  method: string,
): NormalizedProviderWebhookEvent {
  const upperEvent = eventName.trim().toUpperCase();
  const upperMethod = method.trim().toUpperCase();

  if (upperEvent === "OBSERVED_SUCCESS") {
    return "OBSERVED_SUCCESS";
  }
  if (upperEvent === "RECONCILED") {
    return "PROVIDER_RECONCILED_CLAIM";
  }
  if (upperEvent === "MANUAL_REVIEW") {
    return "MANUAL_REVIEW";
  }
  if (upperEvent === "FAILED") {
    return "FAILED";
  }
  if (upperEvent === "EXPIRED") {
    return "EXPIRED";
  }
  if (upperEvent === "CANCELLED") {
    return "CANCELLED";
  }
  if (upperEvent === "SUCCESS") {
    if (upperMethod === "UPI" || upperMethod === "MANUAL_UPI") {
      return "PROVIDER_RECONCILED_CLAIM";
    }
    return "COUNTER_OR_NON_UPI";
  }
  throw new SaasPaymentProviderError(
    "UNRECOGNIZED_EVENT",
    `Unrecognized YouPI-PG webhook event '${upperEvent}'`,
    400,
  );
}

type YoupiHttpSessionConfig = {
  baseUrl: string;
  merchantId: string;
  apiKey: string;
  receivingAccountRef: string;
  allowedCheckoutOrigins: string[];
  allowedReturnOrigins: string[];
};

type YoupiWebhookVerifyConfig = {
  merchantId: string;
  webhookSecret: string;
  webhookMaxSkewMs: number;
};

async function createYoupiHttpSession(params: {
  cfg: YoupiHttpSessionConfig;
  input: CreateProviderOrderInput;
  method: "MANUAL_UPI" | "UPI";
  metadataFlag: "gymosSandbox" | "gymosLive";
  dnsLookupImpl?: DnsLookupAllFn;
  transport: SandboxHttpTransport;
}): Promise<{
  providerSessionId: string;
  providerMethod: string;
  receivingAccountRef: string;
  checkoutUrl: string | null;
}> {
  const { cfg, input, method, metadataFlag, dnsLookupImpl, transport } = params;
  const baseParsed = new URL(cfg.baseUrl);
  const pinnedAddress = await resolveAndValidatePinnedSandboxAddress(
    baseParsed.hostname,
    dnsLookupImpl,
  );

  let safeReturnUrl: string | undefined;
  if (input.returnUrl) {
    let parsedReturn: URL;
    try {
      parsedReturn = new URL(input.returnUrl);
    } catch {
      throw new SaasPaymentProviderError(
        "INVALID_RETURN_URL",
        "Invalid returnUrl",
        400,
      );
    }
    if (parsedReturn.protocol !== "https:") {
      throw new SaasPaymentProviderError(
        "DISALLOWED_RETURN_ORIGIN",
        "Return URL must use https://",
        400,
      );
    }
    if (
      cfg.allowedReturnOrigins.length === 0 ||
      !cfg.allowedReturnOrigins.includes(parsedReturn.origin)
    ) {
      throw new SaasPaymentProviderError(
        "DISALLOWED_RETURN_ORIGIN",
        "Return URL origin is not allowlisted",
        400,
      );
    }
    safeReturnUrl = parsedReturn.href;
  }

  const endpointUrl = `${cfg.baseUrl}/api/v1/payments`;
  const requestBody = JSON.stringify({
    orderId: input.orderId,
    amount: (input.amountPaise / 100).toFixed(2),
    currency: "INR",
    method,
    ...(safeReturnUrl ? { returnUrl: safeReturnUrl } : {}),
    metadata: {
      [metadataFlag]: true,
      accountId: input.accountId,
      planSlug: input.planSlug,
    },
  });

  let httpRes: { status: number; rawText: string };
  try {
    httpRes = await transport({
      endpointUrl,
      pinnedAddress,
      headers: {
        "Content-Type": "application/json",
        "X-Merchant-Id": cfg.merchantId,
        "X-Merchant-Key": cfg.apiKey,
        "Idempotency-Key": input.idempotencyKey,
      },
      body: requestBody,
      timeoutMs: 8000,
    });
  } catch (err) {
    if (err instanceof SaasPaymentProviderError) throw err;
    throw new SaasPaymentProviderError(
      "PROVIDER_UNREACHABLE",
      `YouPI-PG request failed: ${err instanceof Error ? err.message : "network error"}`,
      502,
    );
  }

  if (Buffer.byteLength(httpRes.rawText, "utf8") > YOUPI_MAX_WEBHOOK_BYTES) {
    throw new SaasPaymentProviderError(
      "PROVIDER_RESPONSE_TOO_LARGE",
      "YouPI-PG response exceeded maximum size",
      502,
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(httpRes.rawText);
  } catch {
    throw new SaasPaymentProviderError(
      "PROVIDER_MALFORMED_RESPONSE",
      `YouPI-PG returned non-JSON response (HTTP ${httpRes.status})`,
      502,
    );
  }

  if (httpRes.status < 200 || httpRes.status >= 300) {
    if (httpRes.status === 503 && typeof parsedJson === "object" && parsedJson !== null && "code" in parsedJson && parsedJson.code === "OBSERVERS_UNHEALTHY") {
      throw new SaasPaymentProviderError("PAYMENT_VERIFICATION_OFFLINE", "UPI payments are paused because bank payment verification is disconnected. Please contact GymOS support. No payment was started.", 503);
    }
    throw new SaasPaymentProviderError(
      "PROVIDER_HTTP_ERROR",
      `YouPI-PG rejected session creation (HTTP ${httpRes.status})`,
      httpRes.status >= 400 && httpRes.status < 500 ? 400 : 502,
    );
  }

  const validated = createSessionResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new SaasPaymentProviderError(
      "PROVIDER_INVALID_SCHEMA",
      "YouPI-PG response failed schema validation",
      502,
    );
  }

  const returnedPaise = Number(validated.data.amountPaise);
  if (!Number.isSafeInteger(returnedPaise) || returnedPaise !== input.amountPaise) {
    throw new SaasPaymentProviderError(
      "PROVIDER_RESPONSE_MISMATCH",
      "YouPI-PG response amountPaise mismatched expected order amount",
      502,
    );
  }
  if (validated.data.amount !== undefined) {
    const parsedRupeesPaise = parseRupeesStringToPaise(validated.data.amount);
    if (parsedRupeesPaise !== returnedPaise) {
      throw new SaasPaymentProviderError(
        "PROVIDER_AMOUNT_INCONSISTENT",
        "YouPI-PG response amount string disagreed with amountPaise",
        502,
      );
    }
  }
  if (
    validated.data.orderId !== input.orderId ||
    (validated.data.merchantId && validated.data.merchantId !== cfg.merchantId)
  ) {
    throw new SaasPaymentProviderError(
      "PROVIDER_RESPONSE_MISMATCH",
      "YouPI-PG response mismatched order ID or merchant ID",
      502,
    );
  }

  let verifiedCheckoutUrl: string | null = null;
  if (validated.data.checkoutUrl) {
    let checkoutParsed: URL;
    try {
      checkoutParsed = new URL(validated.data.checkoutUrl);
    } catch {
      throw new SaasPaymentProviderError(
        "PROVIDER_DISALLOWED_CHECKOUT_URL",
        "Provider checkoutUrl is not a valid URL",
        502,
      );
    }
    if (
      checkoutParsed.protocol !== "https:" ||
      checkoutParsed.username ||
      checkoutParsed.password ||
      !cfg.allowedCheckoutOrigins.includes(checkoutParsed.origin)
    ) {
      throw new SaasPaymentProviderError(
        "PROVIDER_DISALLOWED_CHECKOUT_URL",
        "Provider checkoutUrl origin is not allowed",
        502,
      );
    }
    verifiedCheckoutUrl = checkoutParsed.href;
  }

  return {
    providerSessionId: validated.data.paymentId,
    providerMethod: method,
    receivingAccountRef: cfg.receivingAccountRef,
    checkoutUrl: verifiedCheckoutUrl,
  };
}

function verifyAndParseYoupiWebhookWithConfig(
  cfg: YoupiWebhookVerifyConfig,
  input: VerifyProviderWebhookInput,
): VerifiedProviderWebhookEvent {
  if (typeof input.rawBody !== "string" || input.rawBody.length === 0) {
    throw new SaasPaymentProviderError(
      "EMPTY_WEBHOOK_BODY",
      "Webhook body must be non-empty",
      400,
    );
  }
  if (Buffer.byteLength(input.rawBody, "utf8") > YOUPI_MAX_WEBHOOK_BYTES) {
    throw new SaasPaymentProviderError(
      "WEBHOOK_PAYLOAD_TOO_LARGE",
      "Webhook payload exceeds maximum allowed size",
      413,
    );
  }

  const sigV1 = getHeaderCaseInsensitive(input.headers, "x-gateway-signature");
  const sigV2 = getHeaderCaseInsensitive(input.headers, "x-gateway-signature-v2");
  const tsHeader = getHeaderCaseInsensitive(input.headers, "x-gateway-timestamp");
  const deliveryHeader = getHeaderCaseInsensitive(
    input.headers,
    "x-gateway-delivery-id",
  )?.trim();
  const eventHeader = getHeaderCaseInsensitive(
    input.headers,
    "x-gateway-event",
  )?.trim();

  if (!tsHeader || !/^\d{10,16}$/.test(tsHeader.trim())) {
    throw new SaasPaymentProviderError(
      "INVALID_WEBHOOK_TIMESTAMP",
      "Valid numeric X-Gateway-Timestamp header is required",
      401,
    );
  }

  if (!deliveryHeader || deliveryHeader.length > 160) {
    throw new SaasPaymentProviderError(
      "MISSING_DELIVERY_ID",
      "X-Gateway-Delivery-Id header is required for idempotency",
      400,
    );
  }

  if (!sigV2) {
    throw new SaasPaymentProviderError(
      "V2_SIGNATURE_REQUIRED",
      "X-Gateway-Signature-V2 is required; unversioned V1-only webhooks are rejected",
      401,
    );
  }
  if (
    !verifySha256Signature(
      cfg.webhookSecret,
      `${tsHeader.trim()}.${input.rawBody}`,
      sigV2,
    )
  ) {
    throw new SaasPaymentProviderError(
      "INVALID_WEBHOOK_SIGNATURE_V2",
      "Invalid X-Gateway-Signature-V2",
      401,
    );
  }

  if (sigV1 && !verifySha256Signature(cfg.webhookSecret, input.rawBody, sigV1)) {
    throw new SaasPaymentProviderError(
      "INVALID_WEBHOOK_SIGNATURE",
      "X-Gateway-Signature does not match raw body",
      401,
    );
  }

  const nowMs = input.nowMs ?? Date.now();
  const headerTsMs = Number(tsHeader.trim());
  if (
    !Number.isFinite(headerTsMs) ||
    nowMs - headerTsMs > cfg.webhookMaxSkewMs ||
    headerTsMs - nowMs > MAX_FUTURE_SKEW_MS
  ) {
    throw new SaasPaymentProviderError(
      "STALE_WEBHOOK_TIMESTAMP",
      "Webhook timestamp is outside the freshness tolerance window",
      401,
    );
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(input.rawBody);
  } catch {
    throw new SaasPaymentProviderError(
      "MALFORMED_WEBHOOK_JSON",
      "Webhook payload is not valid JSON",
      400,
    );
  }

  const parsed = youpiWebhookPayloadSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new SaasPaymentProviderError(
      "INVALID_WEBHOOK_SCHEMA",
      "Webhook payload failed schema validation",
      400,
    );
  }

  const data = parsed.data;
  if (data.deliveryId !== deliveryHeader) {
    throw new SaasPaymentProviderError(
      "DELIVERY_ID_MISMATCH",
      "X-Gateway-Delivery-Id header does not match signed payload deliveryId",
      400,
    );
  }

  const payloadTs = Number(data.timestamp);
  if (!Number.isFinite(payloadTs) || String(payloadTs) !== tsHeader.trim()) {
    throw new SaasPaymentProviderError(
      "TIMESTAMP_MISMATCH",
      "X-Gateway-Timestamp header does not match signed payload timestamp",
      401,
    );
  }

  if (data.merchantId && data.merchantId !== cfg.merchantId) {
    throw new SaasPaymentProviderError(
      "MERCHANT_MISMATCH",
      "Webhook merchantId does not match configured merchant",
      403,
    );
  }

  if (data.amount !== undefined) {
    const amountStringPaise = parseRupeesStringToPaise(data.amount);
    if (amountStringPaise !== data.amountPaise) {
      throw new SaasPaymentProviderError(
        "AMOUNT_INCONSISTENT",
        "Webhook amount string disagrees with amountPaise",
        400,
      );
    }
  }

  if (eventHeader && eventHeader.toUpperCase() !== data.event.toUpperCase()) {
    throw new SaasPaymentProviderError(
      "EVENT_HEADER_MISMATCH",
      "X-Gateway-Event header does not match payload event",
      400,
    );
  }

  const normalizedEvent = mapYoupiEvent(data.event, data.method);
  const cleanedUtr = data.utr?.trim() || null;

  return {
    provider: "YOUPI_PG",
    merchantId: data.merchantId ?? cfg.merchantId,
    deliveryId: deliveryHeader,
    eventTimestamp: new Date(headerTsMs),
    rawEventName: data.event.toUpperCase(),
    normalizedEvent,
    settlementClaim: data.settlementState?.toUpperCase() ?? "NOT_RECONCILED",
    orderId: data.orderId,
    providerSessionId: data.paymentId,
    amountPaise: data.amountPaise,
    currency: "INR",
    method: data.method.toUpperCase(),
    utrReference: cleanedUtr,
    signatureVerified: true,
  };
}

export class YoupiPgSandboxProvider implements SaasPaymentProviderAdapter {
  readonly providerName = "YOUPI_PG" as const;
  readonly isSandbox = true as const;
  private readonly envOverride?: YoupiPgEnvOverride;
  private readonly dnsLookupImpl?: DnsLookupAllFn;
  private readonly transport: SandboxHttpTransport;

  constructor(options?: {
    envOverride?: YoupiPgEnvOverride;
    dnsLookupImpl?: DnsLookupAllFn;
    transport?: SandboxHttpTransport;
  }) {
    this.envOverride = options?.envOverride;
    this.dnsLookupImpl = options?.dnsLookupImpl;
    this.transport = options?.transport ?? defaultPinnedHttpsPost;
  }

  private loadConfig(): YoupiPgSandboxConfig {
    return assertYoupiPgSandboxConfig(this.envOverride);
  }

  getSandboxMode(): "sandbox-stub" | "sandbox-http" {
    return this.loadConfig().mode;
  }

  async createSandboxOrder(
    input: CreateProviderOrderInput,
  ): Promise<CreateProviderOrderResult> {
    const cfg = this.loadConfig();

    if (input.currency !== "INR") {
      throw new SaasPaymentProviderError(
        "INVALID_CURRENCY",
        "Only INR currency is supported for GymOS SaaS orders",
        400,
      );
    }

    if (cfg.mode === "sandbox-stub") {
      return {
        provider: "YOUPI_PG",
        isSandbox: true,
        mode: "sandbox-stub",
        providerSessionId: `youpi_sbx_${crypto.randomUUID()}`,
        providerMethod: "MANUAL_UPI_SANDBOX",
        receivingAccountRef: cfg.receivingAccountRef,
        checkoutUrl: null,
        status: "PENDING",
      };
    }

    if (!cfg.baseUrl) {
      throw new SaasPaymentProviderError(
        "SANDBOX_BASE_URL_MISSING",
        "YOUPI_PG_SANDBOX_BASE_URL is required for sandbox-http mode",
        503,
      );
    }

    const session = await createYoupiHttpSession({
      cfg: {
        baseUrl: cfg.baseUrl,
        merchantId: cfg.merchantId,
        apiKey: cfg.apiKey,
        receivingAccountRef: cfg.receivingAccountRef,
        allowedCheckoutOrigins: cfg.allowedCheckoutOrigins,
        allowedReturnOrigins: cfg.allowedReturnOrigins,
      },
      input,
      method: "MANUAL_UPI",
      metadataFlag: "gymosSandbox",
      dnsLookupImpl: this.dnsLookupImpl,
      transport: this.transport,
    });

    return {
      provider: "YOUPI_PG",
      isSandbox: true,
      mode: "sandbox-http",
      providerSessionId: session.providerSessionId,
      providerMethod: session.providerMethod,
      receivingAccountRef: session.receivingAccountRef,
      checkoutUrl: session.checkoutUrl,
      status: "PENDING",
    };
  }

  async verifyAndParseWebhook(
    input: VerifyProviderWebhookInput,
  ): Promise<VerifiedProviderWebhookEvent> {
    return verifyAndParseYoupiWebhookWithConfig(this.loadConfig(), input);
  }
}

export class YoupiPgLiveProvider {
  readonly providerName = "YOUPI_PG" as const;
  readonly isSandbox = false as const;
  private readonly envOverride?: YoupiPgLiveEnvOverride;
  private readonly dnsLookupImpl?: DnsLookupAllFn;
  private readonly transport: SandboxHttpTransport;

  constructor(options?: {
    envOverride?: YoupiPgLiveEnvOverride;
    dnsLookupImpl?: DnsLookupAllFn;
    transport?: SandboxHttpTransport;
  }) {
    this.envOverride = options?.envOverride;
    this.dnsLookupImpl = options?.dnsLookupImpl;
    this.transport = options?.transport ?? defaultPinnedHttpsPost;
  }

  private loadConfig(): YoupiPgLiveConfig {
    return assertYoupiPgLiveConfig(this.envOverride);
  }

  async createLiveOrder(input: CreateProviderOrderInput): Promise<{
    provider: "YOUPI_PG";
    isSandbox: false;
    mode: "live-http";
    providerSessionId: string;
    providerMethod: string;
    receivingAccountRef: string;
    checkoutUrl: string | null;
    status: "PENDING";
  }> {
    const cfg = this.loadConfig();

    if (input.currency !== "INR") {
      throw new SaasPaymentProviderError(
        "INVALID_CURRENCY",
        "Only INR currency is supported for GymOS SaaS orders",
        400,
      );
    }

    const session = await createYoupiHttpSession({
      cfg,
      input,
      method: "UPI",
      metadataFlag: "gymosLive",
      dnsLookupImpl: this.dnsLookupImpl,
      transport: this.transport,
    });

    return {
      provider: "YOUPI_PG",
      isSandbox: false,
      mode: "live-http",
      providerSessionId: session.providerSessionId,
      providerMethod: session.providerMethod,
      receivingAccountRef: session.receivingAccountRef,
      checkoutUrl: session.checkoutUrl,
      status: "PENDING",
    };
  }

  async verifyAndParseWebhook(
    input: VerifyProviderWebhookInput,
  ): Promise<VerifiedProviderWebhookEvent> {
    return verifyAndParseYoupiWebhookWithConfig(this.loadConfig(), input);
  }

  async fetchLiveOrderStatus(providerSessionId: string): Promise<{
    paymentId: string;
    orderId: string;
    amountPaise: number;
    currency: "INR";
    normalizedEvent: NormalizedProviderWebhookEvent | null;
    rawStatus: string;
    settlementClaim: string;
    method: string;
    utrReference: string | null;
    completedAt: Date | null;
  } | null> {
    const cfg = this.loadConfig();
    const baseParsed = new URL(cfg.baseUrl);
    const pinnedAddress = await resolveAndValidatePinnedSandboxAddress(
      baseParsed.hostname,
      this.dnsLookupImpl,
    );

    const res = await defaultPinnedHttpsRequest({
      method: "GET",
      endpointUrl: `${cfg.baseUrl}/api/v1/payments/${encodeURIComponent(providerSessionId)}`,
      pinnedAddress,
      headers: {
        Accept: "application/json",
        "X-Merchant-Id": cfg.merchantId,
        "X-Api-Key": cfg.apiKey,
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      timeoutMs: 8_000,
    });

    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300) {
      throw new SaasPaymentProviderError(
        "PROVIDER_STATUS_FETCH_FAILED",
        `YouPI-PG status lookup returned HTTP ${res.status}`,
        502,
      );
    }

    let json: unknown;
    try {
      json = JSON.parse(res.rawText);
    } catch {
      return null;
    }
    const parsed = paymentStatusResponseSchema.safeParse(json);
    if (!parsed.success) return null;

    const rawStatus = parsed.data.status.toUpperCase();
    const method = (parsed.data.method || "UPI").toUpperCase();
    let normalizedEvent: NormalizedProviderWebhookEvent | null = null;
    try {
      normalizedEvent = mapYoupiEvent(rawStatus, method);
    } catch {
      normalizedEvent = null;
    }

    return {
      paymentId: parsed.data.paymentId,
      orderId: parsed.data.orderId,
      amountPaise: parsed.data.amountPaise,
      currency: "INR",
      normalizedEvent,
      rawStatus,
      settlementClaim: parsed.data.settlementState?.toUpperCase() ?? "NOT_RECONCILED",
      method,
      utrReference: parsed.data.utr?.trim() || null,
      completedAt: parsed.data.completedAt ? new Date(parsed.data.completedAt) : null,
    };
  }
}
