/**
 * GymOS Phase D6: Self-Hosted UPI Configuration, Deep-Link Builder, & Signed Order Payloads.
 *
 * Security invariants:
 * - Reads SAAS_UPI_VPA and SAAS_UPI_PAYEE_NAME strictly server-side from environment config.
 * - Never invents, hardcodes, or falls back to any personal/business VPA.
 * - Reuses existing HMAC-SHA256 `signQRData` / `verifyQRData` infrastructure.
 */
import { readEnvVar } from "@/lib/prisma-env";
import { signQRData, verifyQRData } from "@/lib/qr-signing";

const UPI_VPA_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]{2,64}$/;
const DISALLOWED_PLACEHOLDER_VPA_RE =
  /(placeholder|example|your[-_]|changeme|test@test|demo@demo)/i;

export type SaasUpiConfig =
  | {
      configured: true;
      vpa: string;
      payeeName: string;
    }
  | {
      configured: false;
      vpa: null;
      payeeName: string;
      reason: string;
    };

export function getSaasUpiConfig(override?: {
  vpa?: string | null;
  payeeName?: string | null;
}): SaasUpiConfig {
  const rawVpa = (override?.vpa ?? readEnvVar("SAAS_UPI_VPA") ?? "").trim();
  const rawPayee =
    (override?.payeeName ?? readEnvVar("SAAS_UPI_PAYEE_NAME") ?? "GymOS").trim() ||
    "GymOS";

  if (
    !rawVpa ||
    !UPI_VPA_RE.test(rawVpa) ||
    DISALLOWED_PLACEHOLDER_VPA_RE.test(rawVpa)
  ) {
    return {
      configured: false,
      vpa: null,
      payeeName: rawPayee,
      reason:
        "UPI payment collection is not yet configured by platform administration.",
    };
  }

  return {
    configured: true,
    vpa: rawVpa,
    payeeName: rawPayee.slice(0, 80),
  };
}

export function buildUpiPaymentIntentUri(params: {
  vpa: string;
  payeeName: string;
  amountInr: number;
  transactionRef: string;
  transactionNote: string;
}): string {
  const search = new URLSearchParams({
    pa: params.vpa,
    pn: params.payeeName,
    am: params.amountInr.toFixed(2),
    cu: "INR",
    tr: params.transactionRef,
    tn: params.transactionNote.slice(0, 80),
  });
  return `upi://pay?${search.toString()}`;
}

export type SignedSaasOrderPayload = {
  purpose: "saas_upi_order";
  accountId: string;
  planId: string;
  planSlug: string;
  amountInr: number;
  orderRef: string;
  issuedAt: number;
};

export function signSaasOrderPayload(
  payload: Omit<SignedSaasOrderPayload, "purpose" | "issuedAt">,
): string {
  const fullPayload: SignedSaasOrderPayload = {
    ...payload,
    purpose: "saas_upi_order",
    issuedAt: Date.now(),
  };
  return signQRData(fullPayload);
}

export function verifySaasOrderPayload(
  token: string,
): { valid: true; payload: SignedSaasOrderPayload } | { valid: false } {
  const verified = verifyQRData(token);
  if (!verified.valid || !verified.data || typeof verified.data !== "object") {
    return { valid: false };
  }
  const d = verified.data as Record<string, unknown>;
  if (
    d.purpose !== "saas_upi_order" ||
    typeof d.accountId !== "string" ||
    typeof d.planId !== "string" ||
    typeof d.planSlug !== "string" ||
    typeof d.amountInr !== "number" ||
    !Number.isFinite(d.amountInr) ||
    d.amountInr <= 0 ||
    typeof d.orderRef !== "string"
  ) {
    return { valid: false };
  }
  return {
    valid: true,
    payload: d as unknown as SignedSaasOrderPayload,
  };
}
