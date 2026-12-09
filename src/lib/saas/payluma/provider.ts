import crypto from "node:crypto";
import { z } from "zod";
import { readEnvVar } from "@/lib/prisma-env";
import {
  SaasPaymentProviderConfigError,
  SaasPaymentProviderError,
  type CreateProviderOrderInput,
  type NormalizedProviderWebhookEvent,
  type VerifiedProviderWebhookEvent,
  type VerifyProviderWebhookInput,
} from "../payment-provider";
import {
  parseAllowedSandboxHosts,
  resolveAndValidatePinnedSandboxAddress,
  validateYoupiSandboxBaseUrl,
  type DnsLookupAllFn,
} from "../youpi-pg/config";
import {
  defaultPinnedHttpsRequest,
  YOUPI_MAX_WEBHOOK_BYTES,
  type YoupiPaymentAvailability,
} from "../youpi-pg/provider";

const DEFAULT_PAYLUMA_BASE_URL = "https://payluma.in";
const DEFAULT_PAYLUMA_CHECKOUT_ORIGIN = "https://pay.payluma.in";
const PAYLUMA_WEBHOOK_MAX_SKEW_SECONDS = 300;
const HEX_64_RE = /^([0-9a-f]{64})$/i;
const DISALLOWED_PLACEHOLDER_RE = /(placeholder|changeme|example|replace[-_]?me)/i;

export type PaylumaTransport = typeof defaultPinnedHttpsRequest;

export type PaylumaEnvOverride = {
  PAYLUMA_ENABLED?: string;
  PAYLUMA_API_KEY?: string;
  PAYLUMA_WEBHOOK_SECRET?: string;
  PAYLUMA_BASE_URL?: string;
  PAYLUMA_ALLOWED_HOSTS?: string;
  PAYLUMA_ALLOWED_CHECKOUT_ORIGINS?: string;
  PAYLUMA_ALLOWED_RETURN_ORIGINS?: string;
};

export type PaylumaConfig = {
  apiKey: string;
  webhookSecret: string;
  baseUrl: string;
  allowedHosts: string[];
  allowedCheckoutOrigins: string[];
  allowedReturnOrigins: string[];
  mode: "live" | "test";
};

const paylumaMeResponseSchema = z
  .object({
    merchant: z
      .object({
        id: z.string().trim().min(1).max(160),
        name: z.string().trim().min(1).max(200),
      })
      .passthrough(),
    mode: z.enum(["live", "test"]),
    can_accept_payments: z.boolean(),
    blocked_reason: z.string().trim().max(500).nullable().optional(),
    webhook_secret: z.string().trim().max(256).optional(),
  })
  .passthrough();

const paylumaOrderResponseSchema = z
  .object({
    id: z.string().trim().min(1).max(160),
    order_id: z.string().trim().min(1).max(160),
    mode: z.enum(["live", "test"]).optional(),
    status: z.string().trim().min(1).max(64),
    amount: z.coerce.number().positive(),
    amount_payable: z.coerce.number().positive().optional().nullable(),
    checkout_url: z.string().trim().url().max(1024).optional().nullable(),
    upi_link: z.string().trim().max(2048).optional().nullable(),
    expires_at: z.string().trim().max(128).optional().nullable(),
    utr: z.string().trim().max(64).optional().nullable(),
    paid_at: z.string().trim().max(128).optional().nullable(),
  })
  .passthrough();

const paylumaOrderDetailSchema = z
  .object({
    id: z.string().trim().min(1).max(160),
    order_id: z.string().trim().min(1).max(160).optional(),
    merchant_order_id: z.string().trim().min(1).max(160).optional(),
    mode: z.enum(["live", "test"]).optional(),
    status: z.string().trim().min(1).max(64),
    amount: z.coerce.number().positive(),
    amount_payable: z.coerce.number().positive().optional().nullable(),
    amount_paid: z.coerce.number().nonnegative().optional().nullable(),
    utr: z.string().trim().max(64).optional().nullable(),
    paid_at: z.string().trim().max(128).optional().nullable(),
    checkout_url: z.string().trim().url().max(1024).optional().nullable(),
    upi_link: z.string().trim().max(2048).optional().nullable(),
  })
  .passthrough();

const paylumaWebhookPayloadSchema = z
  .object({
    id: z.string().trim().max(160).optional(),
    event: z.string().trim().min(1).max(64),
    data: z
      .object({
        order_id: z.string().trim().min(1).max(160),
        merchant_order_id: z.string().trim().min(1).max(160),
        status: z.string().trim().min(1).max(64),
        amount: z.coerce.number().positive(),
        amount_paid: z.coerce.number().nonnegative().optional().nullable(),
        utr: z.string().trim().max(64).optional().nullable(),
        verified_by: z.string().trim().max(64).optional().nullable(),
        paid_at: z.string().trim().max(128).optional().nullable(),
        source: z.string().trim().max(64).optional().nullable(),
      })
      .passthrough(),
  })
  .passthrough();

const cachedWebhookSecrets = new Map<string, { secret: string; expiresAt: number }>();

function readPaylumaField(
  name: keyof PaylumaEnvOverride,
  override?: PaylumaEnvOverride,
): string {
  if (override !== undefined) {
    return String(override[name] ?? "").trim();
  }
  return (readEnvVar(name) ?? "").trim();
}

export function isPaylumaConfigured(override?: PaylumaEnvOverride): boolean {
  const enabledRaw = readPaylumaField("PAYLUMA_ENABLED", override);
  if (enabledRaw.toLowerCase() === "false") {
    return false;
  }
  const apiKey = readPaylumaField("PAYLUMA_API_KEY", override);
  return (
    apiKey.length >= 12 &&
    !DISALLOWED_PLACEHOLDER_RE.test(apiKey) &&
    (apiKey.startsWith("sk_live_") || apiKey.startsWith("sk_test_") || enabledRaw === "true")
  );
}

function collectRuntimeReturnOrigins(): string[] {
  const out: string[] = [];
  for (const candidate of [
    readEnvVar("NEXTAUTH_URL"),
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
  ]) {
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate.trim());
      if (
        parsed.protocol === "https:" &&
        parsed.hostname !== "localhost" &&
        !out.includes(parsed.origin)
      ) {
        out.push(parsed.origin);
      }
    } catch {
      // Ignore invalid runtime URL candidates
    }
  }
  return out;
}

export function assertPaylumaConfig(override?: PaylumaEnvOverride): PaylumaConfig {
  const enabledRaw = readPaylumaField("PAYLUMA_ENABLED", override);
  if (enabledRaw.toLowerCase() === "false") {
    throw new SaasPaymentProviderConfigError(
      "PAYLUMA_DISABLED",
      "Payluma integration is disabled (PAYLUMA_ENABLED=false).",
      503,
    );
  }

  const apiKey = readPaylumaField("PAYLUMA_API_KEY", override);
  if (!apiKey || apiKey.length < 12 || DISALLOWED_PLACEHOLDER_RE.test(apiKey)) {
    throw new SaasPaymentProviderConfigError(
      "PAYLUMA_MISSING_API_KEY",
      "PAYLUMA_API_KEY is missing or invalid.",
      503,
    );
  }

  const rawBaseUrl = readPaylumaField("PAYLUMA_BASE_URL", override) || DEFAULT_PAYLUMA_BASE_URL;
  let parsedHost = "";
  try {
    parsedHost = new URL(rawBaseUrl).hostname.toLowerCase();
  } catch {
    throw new SaasPaymentProviderConfigError(
      "PAYLUMA_INVALID_BASE_URL",
      "PAYLUMA_BASE_URL must be a valid HTTPS origin.",
      503,
    );
  }

  const rawAllowedHosts = readPaylumaField("PAYLUMA_ALLOWED_HOSTS", override);
  const allowedHosts = rawAllowedHosts
    ? parseAllowedSandboxHosts(rawAllowedHosts)
    : [parsedHost];
  const baseUrl = validateYoupiSandboxBaseUrl(rawBaseUrl, allowedHosts);

  const allowedCheckoutOrigins = readPaylumaField(
    "PAYLUMA_ALLOWED_CHECKOUT_ORIGINS",
    override,
  )
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowedCheckoutOrigins.length === 0) {
    allowedCheckoutOrigins.push(DEFAULT_PAYLUMA_CHECKOUT_ORIGIN, baseUrl);
  }

  const allowedReturnOrigins = readPaylumaField(
    "PAYLUMA_ALLOWED_RETURN_ORIGINS",
    override,
  )
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (override === undefined && allowedReturnOrigins.length === 0) {
    allowedReturnOrigins.push(...collectRuntimeReturnOrigins());
  }

  const webhookSecret = readPaylumaField("PAYLUMA_WEBHOOK_SECRET", override);

  return {
    apiKey,
    webhookSecret,
    baseUrl,
    allowedHosts,
    allowedCheckoutOrigins,
    allowedReturnOrigins,
    mode: apiKey.startsWith("sk_test_") ? "test" : "live",
  };
}

export function getPaylumaPublicStatus(override?: PaylumaEnvOverride): {
  provider: "PAYLUMA";
  liveEnabled: boolean;
  mode: "live-http" | "test-http" | "disabled";
  receivingAccountRef: string | null;
  reason?: string;
} {
  try {
    const cfg = assertPaylumaConfig(override);
    return {
      provider: "PAYLUMA",
      liveEnabled: true,
      mode: cfg.mode === "test" ? "test-http" : "live-http",
      receivingAccountRef:
        cfg.mode === "test" ? "Payluma Test Mode" : "Payluma Direct UPI",
    };
  } catch (err) {
    return {
      provider: "PAYLUMA",
      liveEnabled: false,
      mode: "disabled",
      receivingAccountRef: null,
      reason:
        err instanceof Error ? err.message : "Payluma is not configured.",
    };
  }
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

function mapPaylumaEvent(eventName: string): NormalizedProviderWebhookEvent {
  const normalized = eventName.trim().toLowerCase();
  switch (normalized) {
    case "payment.success":
    case "paid":
      return "OBSERVED_SUCCESS";
    case "payment.expired":
    case "expired":
      return "EXPIRED";
    case "payment.cancelled":
    case "cancelled":
      return "CANCELLED";
    case "payment.reverted":
    case "reverted":
      return "MANUAL_REVIEW";
    default:
      throw new SaasPaymentProviderError(
        "UNRECOGNIZED_PAYLUMA_EVENT",
        `Unrecognized Payluma event '${eventName}'`,
        400,
      );
  }
}

function validateSafeOriginUrl(
  rawUrl: string | null | undefined,
  allowedOrigins: readonly string[],
  errorMessage: string,
): string | undefined {
  if (!rawUrl) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SaasPaymentProviderError("INVALID_RETURN_URL", errorMessage, 400);
  }
  if (parsed.protocol !== "https:") {
    throw new SaasPaymentProviderError(
      "DISALLOWED_RETURN_ORIGIN",
      "Callback and redirect URLs must use https://",
      400,
    );
  }
  if (allowedOrigins.length > 0 && !allowedOrigins.includes(parsed.origin)) {
    throw new SaasPaymentProviderError(
      "DISALLOWED_RETURN_ORIGIN",
      `${errorMessage} origin is not allowlisted`,
      400,
    );
  }
  return parsed.href;
}

export async function fetchPaylumaMe(options?: {
  envOverride?: PaylumaEnvOverride;
  dnsLookupImpl?: DnsLookupAllFn;
  transport?: PaylumaTransport;
}) {
  const cfg = assertPaylumaConfig(options?.envOverride);
  const pinnedAddress = await resolveAndValidatePinnedSandboxAddress(
    new URL(cfg.baseUrl).hostname,
    options?.dnsLookupImpl,
  );
  const res = await (options?.transport ?? defaultPinnedHttpsRequest)({
    method: "GET",
    endpointUrl: `${cfg.baseUrl}/api/v1/me`,
    pinnedAddress,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    timeoutMs: 5000,
  });
  if (res.status < 200 || res.status >= 300) {
    throw new SaasPaymentProviderError(
      res.status === 401 ? "PAYLUMA_UNAUTHORIZED" : "PAYLUMA_UNAVAILABLE",
      `Payluma /api/v1/me returned HTTP ${res.status}`,
      res.status === 401 ? 502 : 503,
    );
  }
  const parsed = paylumaMeResponseSchema.parse(JSON.parse(res.rawText));
  if (parsed.webhook_secret) {
    const keyHash = crypto.createHash("sha256").update(cfg.apiKey).digest("hex");
    cachedWebhookSecrets.set(keyHash, {
      secret: parsed.webhook_secret,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
  }
  return parsed;
}

export async function getPaylumaPaymentAvailability(options?: {
  envOverride?: PaylumaEnvOverride;
  dnsLookupImpl?: DnsLookupAllFn;
  transport?: PaylumaTransport;
}): Promise<YoupiPaymentAvailability> {
  try {
    assertPaylumaConfig(options?.envOverride);
  } catch {
    return {
      provider: "PAYLUMA",
      state: "NOT_CONFIGURED",
      available: false,
      message: "Payluma payments are not configured yet. Please contact GymOS support.",
    };
  }

  try {
    const me = await fetchPaylumaMe(options);
    if (me.can_accept_payments) {
      return {
        provider: "PAYLUMA",
        mode: me.mode,
        state: "READY",
        available: true,
        message:
          me.mode === "test"
            ? "Payluma test UPI checkout is active."
            : "Instant UPI payments are available via Payluma.",
      };
    }
    return {
      provider: "PAYLUMA",
      mode: me.mode,
      state: "VERIFICATION_OFFLINE",
      available: false,
      message:
        me.blocked_reason?.trim() ||
        "UPI payments are currently paused in Payluma. Complete website approval or reconnect bank verification in Payluma Dashboard.",
    };
  } catch (err) {
    if (err instanceof SaasPaymentProviderError && err.code === "PAYLUMA_UNAUTHORIZED") {
      return {
        provider: "PAYLUMA",
        state: "NOT_CONFIGURED",
        available: false,
        message: "Payluma API key is invalid or unauthorized. Check PAYLUMA_API_KEY in Vercel.",
      };
    }
    return {
      provider: "PAYLUMA",
      state: "UNREACHABLE",
      available: false,
      message: "Payluma UPI checkout is temporarily unavailable. Please try again shortly.",
    };
  }
}

export type PaylumaOrderCreateInput = CreateProviderOrderInput & {
  description?: string;
  customerName?: string | null;
  customerEmail?: string | null;
  redirectUrl?: string | null;
  cancelUrl?: string | null;
  notifyUrl?: string | null;
  notes?: Record<string, string>;
};

export type PaylumaOrderCreateResult = {
  provider: "PAYLUMA";
  isSandbox: false;
  mode: "live-http" | "test-http";
  providerSessionId: string;
  providerMethod: "UPI_PAYLUMA";
  receivingAccountRef: string;
  checkoutUrl: string | null;
  upiLink: string | null;
  amountPayableInr: number | null;
  expiresAt: string | null;
  status: "PENDING";
};

export class PaylumaSaasProvider {
  readonly providerName = "PAYLUMA" as const;
  readonly isSandbox = false as const;
  private readonly envOverride?: PaylumaEnvOverride;
  private readonly dnsLookupImpl?: DnsLookupAllFn;
  private readonly transport: PaylumaTransport;

  constructor(options?: {
    envOverride?: PaylumaEnvOverride;
    dnsLookupImpl?: DnsLookupAllFn;
    transport?: PaylumaTransport;
  }) {
    this.envOverride = options?.envOverride;
    this.dnsLookupImpl = options?.dnsLookupImpl;
    this.transport = options?.transport ?? defaultPinnedHttpsRequest;
  }

  private loadConfig(): PaylumaConfig {
    return assertPaylumaConfig(this.envOverride);
  }

  async createLiveOrder(
    input: PaylumaOrderCreateInput,
  ): Promise<PaylumaOrderCreateResult> {
    const cfg = this.loadConfig();
    if (input.currency !== "INR") {
      throw new SaasPaymentProviderError(
        "INVALID_CURRENCY",
        "Only INR currency is supported for GymOS Payluma orders.",
        400,
      );
    }

    const pinnedAddress = await resolveAndValidatePinnedSandboxAddress(
      new URL(cfg.baseUrl).hostname,
      this.dnsLookupImpl,
    );

    const safeRedirectUrl = validateSafeOriginUrl(
      input.redirectUrl ?? input.returnUrl,
      cfg.allowedReturnOrigins,
      "Invalid redirectUrl",
    );
    const safeCancelUrl = validateSafeOriginUrl(
      input.cancelUrl,
      cfg.allowedReturnOrigins,
      "Invalid cancelUrl",
    );
    const safeNotifyUrl = validateSafeOriginUrl(
      input.notifyUrl,
      cfg.allowedReturnOrigins,
      "Invalid notifyUrl",
    );

    const bodyPayload: Record<string, unknown> = {
      amount: Number(input.amountInr.toFixed(2)),
      order_id: input.orderId,
      description: input.description || `${input.planName} — GymOS`,
      ...(input.customerName?.trim() ? { customer_name: input.customerName.trim().slice(0, 120) } : {}),
      ...(input.customerEmail?.trim() ? { customer_email: input.customerEmail.trim().slice(0, 160) } : {}),
      ...(safeRedirectUrl ? { redirect_url: safeRedirectUrl } : {}),
      ...(safeCancelUrl ? { cancel_url: safeCancelUrl } : {}),
      ...(safeNotifyUrl ? { notify_url: safeNotifyUrl } : {}),
      notes: {
        accountId: input.accountId,
        planSlug: input.planSlug,
        ...(input.notes ?? {}),
      },
    };

    let res: { status: number; rawText: string };
    try {
      res = await this.transport({
        method: "POST",
        endpointUrl: `${cfg.baseUrl}/api/v1/orders`,
        pinnedAddress,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify(bodyPayload),
        timeoutMs: 10000,
      });
    } catch (err) {
      if (err instanceof SaasPaymentProviderError) throw err;
      throw new SaasPaymentProviderError(
        "PROVIDER_UNREACHABLE",
        `Payluma order request failed: ${err instanceof Error ? err.message : "network error"}`,
        502,
      );
    }

    if (Buffer.byteLength(res.rawText, "utf8") > YOUPI_MAX_WEBHOOK_BYTES) {
      throw new SaasPaymentProviderError(
        "PROVIDER_RESPONSE_TOO_LARGE",
        "Payluma response exceeded maximum allowed size.",
        502,
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(res.rawText);
    } catch {
      throw new SaasPaymentProviderError(
        "PROVIDER_MALFORMED_RESPONSE",
        `Payluma returned non-JSON response (HTTP ${res.status})`,
        502,
      );
    }

    if (res.status < 200 || res.status >= 300) {
      const errObj =
        typeof rawJson === "object" &&
        rawJson !== null &&
        "error" in rawJson &&
        typeof (rawJson as { error?: unknown }).error === "object" &&
        (rawJson as { error?: unknown }).error !== null
          ? ((rawJson as { error: { code?: unknown; message?: unknown } }).error)
          : null;
      const errCode = typeof errObj?.code === "string" ? errObj.code : "";
      const errMsg =
        typeof errObj?.message === "string" && errObj.message.trim()
          ? errObj.message.trim()
          : `Payluma rejected order creation (HTTP ${res.status})`;

      if (res.status === 403) {
        throw new SaasPaymentProviderError("PAYMENT_VERIFICATION_OFFLINE", errMsg, 503);
      }
      if (res.status === 429) {
        throw new SaasPaymentProviderError(
          "PAYLUMA_BUSY",
          errMsg || "Too many open orders for this amount. Please retry shortly.",
          429,
        );
      }
      throw new SaasPaymentProviderError(
        errCode ? `PAYLUMA_${errCode.toUpperCase()}` : "PROVIDER_HTTP_ERROR",
        errMsg,
        res.status >= 400 && res.status < 500 ? 400 : 502,
      );
    }

    const parsed = paylumaOrderResponseSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new SaasPaymentProviderError(
        "PROVIDER_INVALID_SCHEMA",
        "Payluma order response failed schema validation.",
        502,
      );
    }

    const data = parsed.data;
    if (data.order_id !== input.orderId) {
      throw new SaasPaymentProviderError(
        "PROVIDER_RESPONSE_MISMATCH",
        "Payluma response order_id mismatched expected order.",
        502,
      );
    }
    if (Math.round(data.amount * 100) !== input.amountPaise) {
      throw new SaasPaymentProviderError(
        "PROVIDER_RESPONSE_MISMATCH",
        "Payluma response amount mismatched expected order amount.",
        502,
      );
    }

    let verifiedCheckoutUrl: string | null = null;
    if (data.checkout_url) {
      let parsedCheckout: URL;
      try {
        parsedCheckout = new URL(data.checkout_url);
      } catch {
        throw new SaasPaymentProviderError(
          "PROVIDER_DISALLOWED_CHECKOUT_URL",
          "Payluma checkout_url is invalid.",
          502,
        );
      }
      if (
        parsedCheckout.protocol !== "https:" ||
        !cfg.allowedCheckoutOrigins.includes(parsedCheckout.origin)
      ) {
        throw new SaasPaymentProviderError(
          "PROVIDER_DISALLOWED_CHECKOUT_URL",
          "Payluma checkout_url origin is not allowlisted.",
          502,
        );
      }
      verifiedCheckoutUrl = parsedCheckout.href;
    }

    const upiLink =
      data.upi_link && data.upi_link.toLowerCase().startsWith("upi://")
        ? data.upi_link
        : null;
    const amountPayableInr =
      typeof data.amount_payable === "number" && Number.isFinite(data.amount_payable)
        ? data.amount_payable
        : null;

    return {
      provider: "PAYLUMA",
      isSandbox: false,
      mode: data.mode === "test" ? "test-http" : "live-http",
      providerSessionId: data.id,
      providerMethod: "UPI_PAYLUMA",
      receivingAccountRef:
        amountPayableInr !== null
          ? `Payluma UPI · Pay ₹${amountPayableInr.toFixed(2)}`
          : "Payluma UPI",
      checkoutUrl: verifiedCheckoutUrl,
      upiLink,
      amountPayableInr,
      expiresAt: data.expires_at ?? null,
      status: "PENDING",
    };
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
    const pinnedAddress = await resolveAndValidatePinnedSandboxAddress(
      new URL(cfg.baseUrl).hostname,
      this.dnsLookupImpl,
    );

    const res = await this.transport({
      method: "GET",
      endpointUrl: `${cfg.baseUrl}/api/v1/orders/${encodeURIComponent(providerSessionId)}`,
      pinnedAddress,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      timeoutMs: 8000,
    });

    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300) {
      throw new SaasPaymentProviderError(
        "PROVIDER_STATUS_FETCH_FAILED",
        `Payluma order lookup returned HTTP ${res.status}`,
        502,
      );
    }

    let json: unknown;
    try {
      json = JSON.parse(res.rawText);
    } catch {
      return null;
    }

    const parsed = paylumaOrderDetailSchema.safeParse(json);
    if (!parsed.success) return null;
    const data = parsed.data;
    const merchantOrderId = data.merchant_order_id || data.order_id || "";
    if (!merchantOrderId) return null;

    const rawStatus = data.status.toUpperCase();
    let normalizedEvent: NormalizedProviderWebhookEvent | null = null;
    if (rawStatus === "PAID") {
      normalizedEvent = "OBSERVED_SUCCESS";
    } else if (rawStatus === "EXPIRED") {
      normalizedEvent = "EXPIRED";
    } else if (rawStatus === "CANCELLED") {
      normalizedEvent = "CANCELLED";
    } else if (rawStatus === "REVERTED") {
      normalizedEvent = "MANUAL_REVIEW";
    }

    return {
      paymentId: data.id,
      orderId: merchantOrderId,
      amountPaise: Math.round(data.amount * 100),
      currency: "INR",
      normalizedEvent,
      rawStatus,
      settlementClaim: rawStatus === "PAID" ? "PAID" : "NOT_RECONCILED",
      method: "UPI",
      utrReference: data.utr?.trim() || null,
      completedAt: data.paid_at ? new Date(data.paid_at) : null,
    };
  }

  private async resolveWebhookSecret(): Promise<string> {
    const cfg = this.loadConfig();
    if (cfg.webhookSecret) return cfg.webhookSecret;

    const keyHash = crypto.createHash("sha256").update(cfg.apiKey).digest("hex");
    const cached = cachedWebhookSecrets.get(keyHash);
    if (cached && cached.expiresAt > Date.now() && cached.secret) {
      return cached.secret;
    }

    try {
      const me = await fetchPaylumaMe({
        envOverride: this.envOverride,
        dnsLookupImpl: this.dnsLookupImpl,
        transport: this.transport,
      });
      if (me.webhook_secret) {
        return me.webhook_secret;
      }
    } catch {
      // Fail closed below
    }

    throw new SaasPaymentProviderConfigError(
      "PAYLUMA_MISSING_WEBHOOK_SECRET",
      "PAYLUMA_WEBHOOK_SECRET is required to verify Payluma webhooks.",
      503,
    );
  }

  async verifyAndParseWebhook(
    input: VerifyProviderWebhookInput,
  ): Promise<VerifiedProviderWebhookEvent> {
    if (typeof input.rawBody !== "string" || input.rawBody.length === 0) {
      throw new SaasPaymentProviderError(
        "EMPTY_WEBHOOK_BODY",
        "Webhook body must be non-empty.",
        400,
      );
    }
    if (Buffer.byteLength(input.rawBody, "utf8") > YOUPI_MAX_WEBHOOK_BYTES) {
      throw new SaasPaymentProviderError(
        "WEBHOOK_PAYLOAD_TOO_LARGE",
        "Webhook payload exceeds maximum allowed size.",
        413,
      );
    }

    const sigHeader = getHeaderCaseInsensitive(input.headers, "payluma-signature");
    const eventHeader = getHeaderCaseInsensitive(input.headers, "payluma-event")?.trim();

    if (!sigHeader) {
      throw new SaasPaymentProviderError(
        "MISSING_PAYLUMA_SIGNATURE",
        "Payluma-Signature header is required.",
        401,
      );
    }

    const parts = Object.fromEntries(
      sigHeader.split(",").map((part) => {
        const idx = part.indexOf("=");
        return idx === -1
          ? [part.trim(), ""]
          : [part.slice(0, idx).trim(), part.slice(idx + 1).trim()];
      }),
    );

    const tRaw = parts.t;
    const v1Raw = parts.v1;
    if (!tRaw || !/^\d{9,16}$/.test(tRaw)) {
      throw new SaasPaymentProviderError(
        "INVALID_WEBHOOK_TIMESTAMP",
        "Valid Payluma-Signature timestamp is required.",
        401,
      );
    }
    if (!v1Raw || !HEX_64_RE.test(v1Raw)) {
      throw new SaasPaymentProviderError(
        "INVALID_PAYLUMA_SIGNATURE",
        "Malformed Payluma-Signature v1 digest.",
        401,
      );
    }

    const tsNum = Number(tRaw);
    const tsSeconds = tsNum > 1e12 ? Math.floor(tsNum / 1000) : tsNum;
    const nowSeconds = Math.floor((input.nowMs ?? Date.now()) / 1000);
    if (Math.abs(nowSeconds - tsSeconds) > PAYLUMA_WEBHOOK_MAX_SKEW_SECONDS) {
      throw new SaasPaymentProviderError(
        "STALE_WEBHOOK_TIMESTAMP",
        "Payluma webhook timestamp exceeded 5 minute replay window.",
        401,
      );
    }

    const secret = await this.resolveWebhookSecret();
    const expectedHex = crypto
      .createHmac("sha256", secret)
      .update(`${tRaw}.${input.rawBody}`, "utf8")
      .digest("hex");
    const expectedBuf = Buffer.from(expectedHex, "hex");
    const actualBuf = Buffer.from(v1Raw.toLowerCase(), "hex");
    if (
      expectedBuf.length !== actualBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, actualBuf)
    ) {
      throw new SaasPaymentProviderError(
        "INVALID_PAYLUMA_SIGNATURE",
        "Invalid Payluma-Signature.",
        401,
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(input.rawBody);
    } catch {
      throw new SaasPaymentProviderError(
        "MALFORMED_WEBHOOK_JSON",
        "Payluma webhook payload is not valid JSON.",
        400,
      );
    }

    const parsed = paylumaWebhookPayloadSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new SaasPaymentProviderError(
        "INVALID_WEBHOOK_SCHEMA",
        "Payluma webhook payload failed schema validation.",
        400,
      );
    }

    const payload = parsed.data;
    if (eventHeader && eventHeader.toLowerCase() !== payload.event.toLowerCase()) {
      throw new SaasPaymentProviderError(
        "EVENT_HEADER_MISMATCH",
        "Payluma-Event header does not match payload event.",
        400,
      );
    }

    const normalizedEvent = mapPaylumaEvent(payload.event);
    const deliveryId =
      payload.id?.trim() ||
      `payluma:${payload.data.order_id}:${payload.event.toLowerCase()}:${tRaw}`;

    return {
      provider: "PAYLUMA",
      deliveryId,
      eventTimestamp: new Date(tsSeconds * 1000),
      rawEventName: payload.event.toUpperCase(),
      normalizedEvent,
      settlementClaim:
        payload.data.verified_by?.toUpperCase() === "MANUAL" ? "MANUAL" : "AUTO_UPI",
      orderId: payload.data.merchant_order_id,
      providerSessionId: payload.data.order_id,
      amountPaise: Math.round(payload.data.amount * 100),
      currency: "INR",
      method: "UPI",
      utrReference: payload.data.utr?.trim() || null,
      signatureVerified: true,
    };
  }
}
