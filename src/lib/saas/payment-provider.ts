import type { SaasPaymentOrderStatus } from "@prisma/client";

export type SaasPaymentProviderName = "YOUPI_PG" | "PAYLUMA";

export const ALLOWED_SAAS_PAYMENT_ORDER_TRANSITIONS: Readonly<
  Record<SaasPaymentOrderStatus, readonly SaasPaymentOrderStatus[]>
> = Object.freeze({
  CREATED: ["PENDING", "FAILED", "EXPIRED", "CANCELLED"],
  PENDING: [
    "OBSERVED_SUCCESS",
    "RECONCILIATION_REQUIRED",
    "FAILED",
    "EXPIRED",
    "CANCELLED",
    "REJECTED",
  ],
  OBSERVED_SUCCESS: ["RECONCILIATION_REQUIRED", "RECONCILED", "REJECTED"],
  RECONCILIATION_REQUIRED: ["RECONCILED", "REJECTED"],
  RECONCILED: ["VERIFIED", "REJECTED"],
  VERIFIED: [],
  FAILED: [],
  EXPIRED: [],
  CANCELLED: [],
  REJECTED: [],
});

export const OPEN_SAAS_PAYMENT_ORDER_STATUSES: readonly SaasPaymentOrderStatus[] = [
  "CREATED",
  "PENDING",
  "OBSERVED_SUCCESS",
  "RECONCILIATION_REQUIRED",
];

export const TERMINAL_SAAS_PAYMENT_ORDER_STATUSES: readonly SaasPaymentOrderStatus[] = [
  "VERIFIED",
  "FAILED",
  "EXPIRED",
  "CANCELLED",
  "REJECTED",
];

export function isValidPaymentOrderTransition(
  from: SaasPaymentOrderStatus,
  to: SaasPaymentOrderStatus,
): boolean {
  return ALLOWED_SAAS_PAYMENT_ORDER_TRANSITIONS[from]?.includes(to) ?? false;
}

export class SaasPaymentProviderConfigError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 503) {
    super(message);
    this.name = "SaasPaymentProviderConfigError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class SaasPaymentProviderError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = "SaasPaymentProviderError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export type CreateProviderOrderInput = {
  orderId: string;
  accountId: string;
  planSlug: string;
  planName: string;
  amountInr: number;
  amountPaise: number;
  currency: "INR";
  idempotencyKey: string;
  returnUrl?: string | null;
};

export type CreateProviderOrderResult = {
  provider: SaasPaymentProviderName;
  isSandbox: true;
  mode: "sandbox-stub" | "sandbox-http";
  providerSessionId: string;
  providerMethod: string;
  receivingAccountRef: string;
  checkoutUrl: string | null;
  status: "PENDING";
};

export type VerifyProviderWebhookInput = {
  rawBody: string;
  headers: Record<string, string | undefined>;
  nowMs?: number;
};

export type NormalizedProviderWebhookEvent =
  | "OBSERVED_SUCCESS"
  | "MANUAL_REVIEW"
  | "PROVIDER_RECONCILED_CLAIM"
  | "FAILED"
  | "EXPIRED"
  | "CANCELLED"
  | "COUNTER_OR_NON_UPI";

export type VerifiedProviderWebhookEvent = {
  provider: SaasPaymentProviderName;
  merchantId?: string;
  deliveryId: string;
  eventTimestamp: Date;
  rawEventName: string;
  normalizedEvent: NormalizedProviderWebhookEvent;
  settlementClaim: string;
  orderId: string;
  providerSessionId: string;
  amountPaise: number;
  currency: "INR";
  method: string;
  utrReference: string | null;
  signatureVerified: true;
};

export interface SaasPaymentProviderAdapter {
  readonly providerName: SaasPaymentProviderName;
  readonly isSandbox: true;
  createSandboxOrder(input: CreateProviderOrderInput): Promise<CreateProviderOrderResult>;
  verifyAndParseWebhook(
    input: VerifyProviderWebhookInput,
  ): Promise<VerifiedProviderWebhookEvent>;
}
