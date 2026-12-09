import crypto from "node:crypto";
import { PaymentMethod, PaymentStatus, PaymentTransactionStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createOrExtendMembership } from "@/lib/services/membership.service";
import { toDateOnlyIST } from "@/lib/date-only";
import { clearWorkspaceSampleDataIfActive } from "@/lib/demo/workspace-sample-data";
import { resolveOrCreateGymPlan } from "@/lib/services/plan-resolution";
import { createLogger } from "@/lib/logger";
import { processPaylumaLiveWebhook, processYoupiPgLiveWebhook } from "@/lib/saas/payment-orders";
import { SaasPaymentProviderConfigError, SaasPaymentProviderError } from "@/lib/saas/payment-provider";
import { isPaylumaConfigured, PaylumaSaasProvider } from "@/lib/saas/payluma/provider";
import { readEnvVar } from "@/lib/prisma-env";

const logger = createLogger("youpi-transactions");

export class YoupiTransactionError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = "YoupiTransactionError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function getYoupiServerConfig() {
  const baseUrl = (
    process.env.YOUPI_BASE_URL ||
    process.env.YOUPI_PG_LIVE_BASE_URL ||
    process.env.NEXT_PUBLIC_YOUPI_BASE_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");

  const merchantId = (
    process.env.YOUPI_MERCHANT_ID ||
    process.env.YOUPI_PG_LIVE_MERCHANT_ID ||
    "00000000-0000-0000-0000-000000000001"
  ).trim();

  const apiKey = (
    process.env.YOUPI_MERCHANT_API_KEY ||
    process.env.YOUPI_PG_LIVE_API_KEY ||
    ""
  ).trim();

  const webhookSecret = (
    process.env.YOUPI_WEBHOOK_SECRET ||
    process.env.YOUPI_PG_LIVE_WEBHOOK_SECRET ||
    ""
  ).trim();

  return { baseUrl, merchantId, apiKey, webhookSecret };
}

function constantTimeHexMatch(a: string, b: string): boolean {
  const left = a.trim().toLowerCase().replace(/^sha256=/, "");
  const right = b.trim().toLowerCase().replace(/^sha256=/, "");
  if (!left || !right || left.length !== right.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(left, "utf8"), Buffer.from(right, "utf8"));
  } catch {
    return false;
  }
}

function getYoupiWebhookSecrets(secretOverride?: string): string[] {
  if (secretOverride !== undefined) {
    const trimmed = secretOverride.trim();
    return trimmed ? [trimmed] : [];
  }
  const unique = new Set<string>();
  for (const raw of [
    process.env.YOUPI_WEBHOOK_SECRET,
    process.env.YOUPI_PG_LIVE_WEBHOOK_SECRET,
  ]) {
    const trimmed = (raw ?? "").trim();
    if (trimmed) unique.add(trimmed);
  }
  return Array.from(unique);
}

export function verifyYoupiWebhookHmac(
  rawBody: string,
  headers: Headers,
  secretOverride?: string,
): boolean {
  const secrets = getYoupiWebhookSecrets(secretOverride);
  if (secrets.length === 0 || !rawBody) return false;

  const v2Sig = headers.get("x-gateway-signature-v2");
  const ts = headers.get("x-gateway-timestamp");
  const v1Sig =
    headers.get("x-gateway-signature") ||
    headers.get("x-youpi-signature") ||
    headers.get("x-webhook-signature");

  for (const secret of secrets) {
    if (v2Sig && ts) {
      const expectedV2 = crypto
        .createHmac("sha256", secret)
        .update(`${ts}.${rawBody}`, "utf8")
        .digest("hex");
      if (constantTimeHexMatch(v2Sig, expectedV2)) return true;
    }

    if (v1Sig) {
      const expectedV1 = crypto
        .createHmac("sha256", secret)
        .update(rawBody, "utf8")
        .digest("hex");
      if (constantTimeHexMatch(v1Sig, expectedV1)) return true;
    }
  }

  return false;
}

export function normalizeUtrNumber(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, "");
  return cleaned.length >= 6 ? cleaned.slice(0, 64) : null;
}

function serializeTransaction(row: {
  id: string;
  gymId: string;
  orderId: string;
  memberId: string;
  planId: string;
  amount: Prisma.Decimal | number | string;
  status: PaymentTransactionStatus;
  utrNumber: string | null;
  youpiPaymentId: string | null;
  checkoutUrl: string | null;
  rawPayload?: Prisma.JsonValue | null;
  customerName: string | null;
  customerPhone: string | null;
  appliedPaymentId: string | null;
  verifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  Member?: { id: string; name: string; phone: string; nextRenewalDate: Date | null; status: string } | null;
  Plan?: { id: string; name: string; durationDays: number; price: Prisma.Decimal | number | string } | null;
}) {
  const raw =
    row.rawPayload && typeof row.rawPayload === "object" && !Array.isArray(row.rawPayload)
      ? (row.rawPayload as Record<string, unknown>)
      : null;
  const provider =
    typeof raw?.provider === "string"
      ? raw.provider
      : row.youpiPaymentId?.startsWith("ord_")
        ? "PAYLUMA"
        : "YOUPI_PG";
  const upiLink =
    typeof raw?.upi_link === "string" && raw.upi_link.toLowerCase().startsWith("upi://")
      ? raw.upi_link
      : null;
  const amountPayable =
    typeof raw?.amount_payable === "number" && Number.isFinite(raw.amount_payable)
      ? raw.amount_payable
      : null;

  return {
    id: row.id,
    gymId: row.gymId,
    orderId: row.orderId,
    memberId: row.memberId,
    planId: row.planId,
    provider,
    amount: Number(row.amount),
    amountPayable,
    upiLink,
    status: row.status,
    utrNumber: row.utrNumber,
    youpiPaymentId: row.youpiPaymentId,
    checkoutUrl: row.checkoutUrl,
    customerName: row.customerName ?? row.Member?.name ?? null,
    customerPhone: row.customerPhone ?? row.Member?.phone ?? null,
    memberName: row.Member?.name ?? row.customerName ?? null,
    memberPhone: row.Member?.phone ?? row.customerPhone ?? null,
    memberStatus: row.Member?.status ?? null,
    membershipExpiryDate: row.Member?.nextRenewalDate?.toISOString() ?? null,
    planName: row.Plan?.name ?? null,
    planDurationDays: row.Plan?.durationDays ?? null,
    appliedPaymentId: row.appliedPaymentId,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function resolveMemberCallbackOrigin(returnUrl?: string | null): string | null {
  for (const candidate of [
    returnUrl ?? undefined,
    readEnvVar("NEXTAUTH_URL"),
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
  ]) {
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate.trim());
      if (parsed.protocol === "https:" && parsed.hostname !== "localhost") {
        return parsed.origin;
      }
    } catch {
      // Ignore malformed candidates
    }
  }
  return null;
}

export async function createYoupiPaymentOrder(input: {
  gymId: string;
  actorUserId: string;
  memberId: string;
  planId: string;
  amountOverride?: number | null;
  customerName?: string | null;
  customerPhone?: string | null;
  returnUrl?: string | null;
}) {
  const usePayluma = isPaylumaConfigured();
  const cfg = getYoupiServerConfig();
  if (!usePayluma && (!cfg.baseUrl || !cfg.apiKey || !cfg.merchantId)) {
    throw new YoupiTransactionError(
      "YOUPI_NOT_CONFIGURED",
      "Payment gateway environment variables are missing.",
      503,
    );
  }

  const [member, plan] = await Promise.all([
    prisma.member.findFirst({
      where: { id: input.memberId, gymId: input.gymId, deletedAt: null },
      select: { id: true, name: true, phone: true },
    }),
    prisma.plan.findFirst({
      where: { id: input.planId, gymId: input.gymId },
      select: { id: true, name: true, durationDays: true, price: true },
    }),
  ]);

  if (!member) {
    throw new YoupiTransactionError("MEMBER_NOT_FOUND", "Member not found in this gym.", 404);
  }
  if (!plan) {
    throw new YoupiTransactionError("PLAN_NOT_FOUND", "Selected membership plan not found.", 404);
  }

  const resolvedAmount =
    typeof input.amountOverride === "number" && Number.isFinite(input.amountOverride) && input.amountOverride > 0
      ? Number(input.amountOverride.toFixed(2))
      : Number(plan.price);

  if (!Number.isFinite(resolvedAmount) || resolvedAmount <= 0) {
    throw new YoupiTransactionError("INVALID_AMOUNT", "Payment amount must be greater than zero.", 400);
  }

  const orderId = `gym_ord_${crypto.randomBytes(8).toString("hex")}`;
  const customerName = input.customerName?.trim() || member.name;
  const customerPhone = input.customerPhone?.trim() || member.phone;

  let youpiPaymentId: string | null = null;
  let checkoutUrl: string | null = null;
  let gatewayJson: Record<string, unknown> = {};

  if (usePayluma) {
    try {
      const origin = resolveMemberCallbackOrigin(input.returnUrl);
      const payluma = new PaylumaSaasProvider();
      const session = await payluma.createLiveOrder({
        orderId,
        accountId: input.gymId,
        planSlug: plan.id,
        planName: plan.name,
        amountInr: resolvedAmount,
        amountPaise: Math.round(resolvedAmount * 100),
        currency: "INR",
        idempotencyKey: orderId,
        description: `${plan.name} — ${member.name}`,
        customerName,
        ...(origin
          ? {
              redirectUrl: input.returnUrl && input.returnUrl.startsWith(origin)
                ? input.returnUrl
                : `${origin}/dashboard/payments?payluma_order=${encodeURIComponent(orderId)}`,
              cancelUrl: `${origin}/dashboard/payments`,
              notifyUrl: `${origin}/api/webhooks/payluma`,
            }
          : {}),
        notes: {
          source: "gym_member_checkout",
          gymId: input.gymId,
          memberId: member.id,
          planId: plan.id,
          orderId,
        },
      });
      youpiPaymentId = session.providerSessionId;
      checkoutUrl = session.checkoutUrl;
      gatewayJson = {
        provider: "PAYLUMA",
        id: session.providerSessionId,
        checkout_url: session.checkoutUrl,
        upi_link: session.upiLink,
        amount_payable: session.amountPayableInr,
        expires_at: session.expiresAt,
      };
    } catch (err) {
      if (err instanceof SaasPaymentProviderError || err instanceof SaasPaymentProviderConfigError) {
        throw new YoupiTransactionError(err.code, err.message, err.statusCode);
      }
      throw new YoupiTransactionError(
        "PAYLUMA_ORDER_FAILED",
        "Could not create Payluma payment order.",
        502,
      );
    }
  } else {
    let gatewayRes: Response;
    try {
      gatewayRes = await fetch(`${cfg.baseUrl}/api/v1/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Merchant-Id": cfg.merchantId,
          "X-Merchant-Key": cfg.apiKey,
          "Idempotency-Key": orderId,
        },
        body: JSON.stringify({
          orderId,
          amount: resolvedAmount.toFixed(2),
          currency: "INR",
          method: "UPI",
          description: `${plan.name} — ${member.name}`,
          customer: {
            name: customerName,
            phone: customerPhone,
          },
          ...(input.returnUrl ? { returnUrl: input.returnUrl } : {}),
          metadata: {
            source: "gym_member_checkout",
            gymId: input.gymId,
            memberId: member.id,
            planId: plan.id,
            orderId,
          },
        }),
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      logger.warn("YouPI-PG member order request failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      throw new YoupiTransactionError(
        "YOUPI_UNREACHABLE",
        "Could not connect to YouPI-PG gateway. Please try again shortly.",
        502,
      );
    }

    gatewayJson = (await gatewayRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!gatewayRes.ok) {
      if (gatewayRes.status === 503 && gatewayJson.code === "OBSERVERS_UNHEALTHY") {
        throw new YoupiTransactionError(
          "PAYMENT_VERIFICATION_OFFLINE",
          "UPI payments are paused because bank payment verification is disconnected. Please contact GymOS support. No payment was started.",
          503,
        );
      }
      const errMsg =
        typeof gatewayJson.error === "string"
          ? gatewayJson.error
          : `YouPI-PG returned HTTP ${gatewayRes.status}`;
      throw new YoupiTransactionError(
        "YOUPI_ORDER_FAILED",
        errMsg,
        gatewayRes.status >= 400 && gatewayRes.status < 500 ? 400 : 502,
      );
    }

    youpiPaymentId =
      typeof gatewayJson.paymentId === "string"
        ? gatewayJson.paymentId
        : typeof gatewayJson.id === "string"
          ? gatewayJson.id
          : null;

    const rawCheckoutUrl =
      typeof gatewayJson.checkoutUrl === "string" ? gatewayJson.checkoutUrl : null;
    checkoutUrl = rawCheckoutUrl
      ? rawCheckoutUrl.startsWith("http")
        ? rawCheckoutUrl
        : `${cfg.baseUrl}${rawCheckoutUrl.startsWith("/") ? "" : "/"}${rawCheckoutUrl}`
      : youpiPaymentId
        ? `${cfg.baseUrl}/checkout/${encodeURIComponent(youpiPaymentId)}`
        : null;
  }

  await clearWorkspaceSampleDataIfActive(input.gymId, { excludeMemberId: member.id });

  const txRow = await prisma.paymentTransaction.create({
    data: {
      gymId: input.gymId,
      orderId,
      memberId: member.id,
      planId: plan.id,
      amount: resolvedAmount,
      status: PaymentTransactionStatus.PENDING,
      youpiPaymentId,
      checkoutUrl,
      customerName,
      customerPhone,
      createdByUserId: input.actorUserId,
      rawPayload: gatewayJson as Prisma.InputJsonValue,
    },
    include: {
      Member: { select: { id: true, name: true, phone: true, nextRenewalDate: true, status: true } },
      Plan: { select: { id: true, name: true, durationDays: true, price: true } },
    },
  });

  return serializeTransaction(txRow);
}

async function syncPendingMemberTransaction(row: {
  id: string;
  gymId: string;
  orderId: string;
  amount: Prisma.Decimal | number | string;
  status: PaymentTransactionStatus;
  youpiPaymentId: string | null;
  appliedPaymentId: string | null;
  rawPayload?: Prisma.JsonValue | null;
}): Promise<boolean> {
  if (row.status !== PaymentTransactionStatus.PENDING || row.appliedPaymentId || !row.youpiPaymentId) {
    return false;
  }

  const rawObj =
    row.rawPayload && typeof row.rawPayload === "object" && !Array.isArray(row.rawPayload)
      ? (row.rawPayload as Record<string, unknown>)
      : null;
  const isPaylumaOrder =
    rawObj?.provider === "PAYLUMA" || row.youpiPaymentId.startsWith("ord_");

  if (isPaylumaOrder) {
    if (!isPaylumaConfigured()) return false;
    try {
      const remote = await new PaylumaSaasProvider().fetchLiveOrderStatus(row.youpiPaymentId);
      const expectedPaise = Math.round(Number(row.amount) * 100);
      if (
        !remote ||
        !remote.normalizedEvent ||
        remote.orderId !== row.orderId ||
        remote.paymentId !== row.youpiPaymentId ||
        remote.amountPaise !== expectedPaise
      ) {
        return false;
      }
      if (remote.normalizedEvent === "OBSERVED_SUCCESS") {
        await settleYoupiTransaction({
          orderId: row.orderId,
          targetStatus: "OBSERVED_SUCCESS",
          utrNumber: remote.utrReference,
          rawPayload: {
            provider: "PAYLUMA",
            ...remote,
            completedAt: remote.completedAt?.toISOString() ?? null,
          } as unknown as Prisma.InputJsonValue,
          expectedGymId: row.gymId,
        });
        return true;
      }
      if (remote.normalizedEvent === "EXPIRED" || remote.normalizedEvent === "CANCELLED") {
        const updated = await prisma.paymentTransaction.updateMany({
          where: { id: row.id, appliedPaymentId: null, status: PaymentTransactionStatus.PENDING },
          data: { status: PaymentTransactionStatus.EXPIRED },
        });
        return updated.count > 0;
      }
      return false;
    } catch {
      return false;
    }
  }

  const cfg = getYoupiServerConfig();
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.merchantId) {
    return false;
  }

  try {
    const res = await fetch(
      `${cfg.baseUrl}/api/v1/payments/${encodeURIComponent(row.youpiPaymentId)}`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          "X-Merchant-Id": cfg.merchantId,
          "X-Merchant-Key": cfg.apiKey,
          "X-Api-Key": cfg.apiKey,
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!res.ok) return false;
    const remote = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!remote || typeof remote !== "object") return false;

    const remoteOrderId = typeof remote.orderId === "string" ? remote.orderId.trim() : "";
    const remotePaymentId = typeof remote.paymentId === "string" ? remote.paymentId.trim() : "";
    if (
      remoteOrderId !== row.orderId ||
      (remotePaymentId && remotePaymentId !== row.youpiPaymentId)
    ) {
      return false;
    }

    if (remote.currency && String(remote.currency).toUpperCase() !== "INR") {
      return false;
    }

    const expectedPaise = Math.round(Number(row.amount) * 100);
    const remotePaise =
      remote.amountPaise !== undefined && remote.amountPaise !== null
        ? Number(remote.amountPaise)
        : remote.amount !== undefined && remote.amount !== null
          ? Math.round(Number(remote.amount) * 100)
          : NaN;
    if (!Number.isSafeInteger(remotePaise) || remotePaise !== expectedPaise) {
      return false;
    }

    const rawEvent = String(remote.status || remote.event || "")
      .trim()
      .toUpperCase();
    const method = String(remote.method || "UPI").trim().toUpperCase();
    const utrCandidate =
      (typeof remote.utr === "string" && remote.utr) ||
      (typeof remote.utrNumber === "string" && remote.utrNumber) ||
      null;

    if (
      rawEvent === "OBSERVED_SUCCESS" ||
      rawEvent === "RECONCILED" ||
      rawEvent === "VERIFIED" ||
      ((rawEvent === "SUCCESS" || rawEvent === "PAYMENT_SUCCESS") &&
        (method === "UPI" || method === "MANUAL_UPI"))
    ) {
      await settleYoupiTransaction({
        orderId: row.orderId,
        targetStatus: "OBSERVED_SUCCESS",
        utrNumber: utrCandidate,
        rawPayload: remote as Prisma.InputJsonValue,
        expectedGymId: row.gymId,
      });
      return true;
    }

    if (["EXPIRED", "CANCELLED", "TIMED_OUT"].includes(rawEvent)) {
      const updated = await prisma.paymentTransaction.updateMany({
        where: { id: row.id, appliedPaymentId: null, status: PaymentTransactionStatus.PENDING },
        data: {
          status: PaymentTransactionStatus.EXPIRED,
          rawPayload: remote as Prisma.InputJsonValue,
        },
      });
      return updated.count > 0;
    }

    if (["FAILED", "PAYMENT_FAILED", "REJECTED"].includes(rawEvent)) {
      const updated = await prisma.paymentTransaction.updateMany({
        where: { id: row.id, appliedPaymentId: null, status: PaymentTransactionStatus.PENDING },
        data: {
          status: PaymentTransactionStatus.FAILED,
          rawPayload: remote as Prisma.InputJsonValue,
        },
      });
      return updated.count > 0;
    }

    return false;
  } catch {
    return false;
  }
}

export async function getYoupiTransactionStatus(input: { gymId: string; orderId: string }) {
  let row = await prisma.paymentTransaction.findFirst({
    where: { orderId: input.orderId, gymId: input.gymId },
    include: {
      Member: { select: { id: true, name: true, phone: true, nextRenewalDate: true, status: true } },
      Plan: { select: { id: true, name: true, durationDays: true, price: true } },
    },
  });
  if (!row) {
    throw new YoupiTransactionError("ORDER_NOT_FOUND", "Payment transaction not found.", 404);
  }
  const synced = await syncPendingMemberTransaction(row);
  if (synced) {
    const refreshed = await prisma.paymentTransaction.findFirst({
      where: { orderId: input.orderId, gymId: input.gymId },
      include: {
        Member: { select: { id: true, name: true, phone: true, nextRenewalDate: true, status: true } },
        Plan: { select: { id: true, name: true, durationDays: true, price: true } },
      },
    });
    if (refreshed) row = refreshed;
  }
  return serializeTransaction(row);
}

export async function listYoupiTransactionsForGym(input: {
  gymId: string;
  status?: PaymentTransactionStatus;
  limit?: number;
}) {
  let rows = await prisma.paymentTransaction.findMany({
    where: {
      gymId: input.gymId,
      ...(input.status ? { status: input.status } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(input.limit ?? 50, 1), 200),
    include: {
      Member: { select: { id: true, name: true, phone: true, nextRenewalDate: true, status: true } },
      Plan: { select: { id: true, name: true, durationDays: true, price: true } },
    },
  });

  const pendingToSync = rows
    .filter((r) => r.status === PaymentTransactionStatus.PENDING && Boolean(r.youpiPaymentId))
    .slice(0, 3);
  if (pendingToSync.length > 0) {
    let anyChanged = false;
    for (const row of pendingToSync) {
      if (await syncPendingMemberTransaction(row)) {
        anyChanged = true;
      }
    }
    if (anyChanged) {
      rows = await prisma.paymentTransaction.findMany({
        where: {
          gymId: input.gymId,
          ...(input.status ? { status: input.status } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: Math.min(Math.max(input.limit ?? 50, 1), 200),
        include: {
          Member: { select: { id: true, name: true, phone: true, nextRenewalDate: true, status: true } },
          Plan: { select: { id: true, name: true, durationDays: true, price: true } },
        },
      });
    }
  }

  return rows.map(serializeTransaction);
}

async function resolveActorUserIdForGym(
  db: Prisma.TransactionClient,
  gymId: string,
  preferredUserId: string | null,
): Promise<string> {
  if (preferredUserId) return preferredUserId;
  const gym = await db.gym.findUnique({
    where: { id: gymId },
    select: { accountId: true },
  });
  if (gym?.accountId) {
    const member = await db.accountMembership.findFirst({
      where: { accountId: gym.accountId, isActive: true },
      orderBy: { createdAt: "asc" },
      select: { userId: true },
    });
    if (member?.userId) return member.userId;
  }
  const fallbackUser = await db.user.findFirst({
    where: { isSuperAdmin: true },
    select: { id: true },
  });
  if (!fallbackUser) {
    throw new YoupiTransactionError("NO_ACTOR_USER", "Could not resolve staff user for settlement.", 500);
  }
  return fallbackUser.id;
}

export async function settleYoupiTransaction(input: {
  orderId: string;
  targetStatus: "OBSERVED_SUCCESS" | "VERIFIED";
  utrNumber: string | null;
  rawPayload?: Prisma.InputJsonValue;
  actorUserId?: string | null;
  expectedGymId?: string;
}) {
  const normalizedUtr = normalizeUtrNumber(input.utrNumber);

  return prisma.$transaction(
    async (tx) => {
      const existing = await tx.paymentTransaction.findFirst({
        where: {
          orderId: input.orderId,
          ...(input.expectedGymId ? { gymId: input.expectedGymId } : {}),
        },
        include: {
          Member: { select: { id: true, name: true, phone: true, nextRenewalDate: true, status: true } },
          Plan: { select: { id: true, name: true, durationDays: true, price: true } },
        },
      });

      if (!existing) {
        throw new YoupiTransactionError("ORDER_NOT_FOUND", "Payment transaction not found.", 404);
      }

      if (normalizedUtr) {
        const duplicateUtr = await tx.paymentTransaction.findFirst({
          where: {
            utrNumber: normalizedUtr,
            NOT: { id: existing.id },
          },
          select: { orderId: true },
        });
        if (duplicateUtr) {
          throw new YoupiTransactionError(
            "DUPLICATE_UTR",
            `UTR ${normalizedUtr} is already linked to order ${duplicateUtr.orderId}.`,
            409,
          );
        }
      }

      if (existing.appliedPaymentId) {
        const nextStatus =
          input.targetStatus === "VERIFIED"
            ? PaymentTransactionStatus.VERIFIED
            : existing.status;

        const refreshed = await tx.paymentTransaction.update({
          where: { id: existing.id },
          data: {
            status: nextStatus,
            ...(normalizedUtr && !existing.utrNumber ? { utrNumber: normalizedUtr } : {}),
            ...(input.rawPayload ? { rawPayload: input.rawPayload } : {}),
            ...(input.targetStatus === "VERIFIED" && !existing.verifiedAt
              ? {
                  verifiedByUserId: input.actorUserId ?? null,
                  verifiedAt: new Date(),
                }
              : {}),
          },
          include: {
            Member: { select: { id: true, name: true, phone: true, nextRenewalDate: true, status: true } },
            Plan: { select: { id: true, name: true, durationDays: true, price: true } },
          },
        });

        return {
          transaction: serializeTransaction(refreshed),
          alreadySettled: true,
        };
      }

      const actorUserId = await resolveActorUserIdForGym(
        tx,
        existing.gymId,
        input.actorUserId ?? existing.createdByUserId,
      );

      const dateOnly = toDateOnlyIST(new Date());
      await clearWorkspaceSampleDataIfActive(existing.gymId, { excludeMemberId: existing.memberId });

      const resolvedPlan = await resolveOrCreateGymPlan(tx, {
        gymId: existing.gymId,
        planId: existing.planId,
        amount: Number(existing.amount),
      });

      const payment = await tx.payment.create({
        data: {
          memberId: existing.memberId,
          gymId: existing.gymId,
          amount: Number(existing.amount),
          method: PaymentMethod.UPI,
          status: PaymentStatus.COMPLETED,
          reference: normalizedUtr ?? existing.orderId,
          notes: `YouPI-PG (${existing.orderId})${normalizedUtr ? ` · UTR ${normalizedUtr}` : ""}`,
          receivedById: actorUserId,
          receivedAt: dateOnly,
          paymentDate: dateOnly,
          planId: resolvedPlan.id,
          source: "MANUAL",
          month: dateOnly.getMonth() + 1,
          year: dateOnly.getFullYear(),
        },
      });

      await createOrExtendMembership(
        {
          memberId: existing.memberId,
          gymId: existing.gymId,
          planId: resolvedPlan.id,
          amount: Number(existing.amount),
          paymentDate: dateOnly,
          userId: actorUserId,
          sourcePaymentId: payment.id,
        },
        tx,
      );

      const claim = await tx.paymentTransaction.updateMany({
        where: { id: existing.id, appliedPaymentId: null },
        data: {
          status:
            input.targetStatus === "VERIFIED"
              ? PaymentTransactionStatus.VERIFIED
              : PaymentTransactionStatus.OBSERVED_SUCCESS,
          ...(normalizedUtr ? { utrNumber: normalizedUtr } : {}),
          ...(input.rawPayload ? { rawPayload: input.rawPayload } : {}),
          appliedPaymentId: payment.id,
          ...(input.targetStatus === "VERIFIED"
            ? {
                verifiedByUserId: actorUserId,
                verifiedAt: new Date(),
              }
            : {}),
        },
      });

      if (claim.count === 0) {
        throw new YoupiTransactionError("CONCURRENT_SETTLEMENT", "Concurrent settlement detected.", 409);
      }

      const updated = await tx.paymentTransaction.findUniqueOrThrow({
        where: { id: existing.id },
        include: {
          Member: { select: { id: true, name: true, phone: true, nextRenewalDate: true, status: true } },
          Plan: { select: { id: true, name: true, durationDays: true, price: true } },
        },
      });

      return {
        transaction: serializeTransaction(updated),
        alreadySettled: false,
      };
    },
    { timeout: 30000 },
  );
}

export async function processYoupiMemberWebhook(rawBody: string, headers: Headers) {
  if (!verifyYoupiWebhookHmac(rawBody, headers)) {
    return {
      statusCode: 401,
      body: { success: false, error: "Invalid YouPI-PG webhook signature", code: "INVALID_SIGNATURE" },
    };
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return { statusCode: 400, body: { success: false, error: "Malformed JSON payload" } };
  }

  const meta =
    payload.metadata && typeof payload.metadata === "object"
      ? (payload.metadata as Record<string, unknown>)
      : {};

  const orderId =
    (typeof payload.orderId === "string" && payload.orderId.trim()) ||
    (typeof meta.orderId === "string" && meta.orderId.trim()) ||
    "";

  if (!orderId) {
    return { statusCode: 400, body: { success: false, error: "Missing orderId in webhook payload" } };
  }

  const txRow = await prisma.paymentTransaction.findFirst({
    where: {
      orderId,
      ...(typeof meta.gymId === "string" && meta.gymId.trim()
        ? { gymId: meta.gymId.trim() }
        : {}),
    },
    select: { id: true, status: true, appliedPaymentId: true },
  });

  if (!txRow) {
    // Fallback cleanly if webhook belongs to a SaaS subscription order
    const headerRecord = Object.fromEntries(headers.entries());
    try {
      const saasResult = await processYoupiPgLiveWebhook({ rawBody, headers: headerRecord });
      return { statusCode: 200, body: { success: true, scope: "saas", ...saasResult } };
    } catch (err: unknown) {
      if (err instanceof SaasPaymentProviderError && err.code !== "UNKNOWN_ORDER") {
        logger.warn("SaaS fallback webhook rejected:", {
          code: err.code,
          statusCode: err.statusCode,
          error: err.message,
        });
        return {
          statusCode: err.statusCode,
          body: { success: false, scope: "saas", code: err.code, error: err.message },
        };
      }
      logger.warn("SaaS fallback webhook notice:", {
        error: err instanceof Error ? err.message : String(err),
      });
      return { statusCode: 404, body: { success: false, error: "Order not found" } };
    }
  }

  const rawEvent = String(
    payload.event || headers.get("x-gateway-event") || payload.status || "",
  )
    .trim()
    .toUpperCase();

  const utrCandidate =
    (typeof payload.utr === "string" && payload.utr) ||
    (typeof payload.utrNumber === "string" && payload.utrNumber) ||
    null;

  if (["SUCCESS", "OBSERVED_SUCCESS", "RECONCILED", "PAYMENT_SUCCESS", "VERIFIED"].includes(rawEvent)) {
    const settled = await settleYoupiTransaction({
      orderId,
      targetStatus: "OBSERVED_SUCCESS",
      utrNumber: utrCandidate,
      rawPayload: payload as Prisma.InputJsonValue,
    });
    return { statusCode: 200, body: { success: true, ...settled } };
  }

  if (["EXPIRED", "CANCELLED", "TIMED_OUT"].includes(rawEvent)) {
    if (!txRow.appliedPaymentId) {
      await prisma.paymentTransaction.updateMany({
        where: { id: txRow.id, appliedPaymentId: null, status: PaymentTransactionStatus.PENDING },
        data: {
          status: PaymentTransactionStatus.EXPIRED,
          rawPayload: payload as Prisma.InputJsonValue,
        },
      });
    }
    return { statusCode: 200, body: { success: true, orderId, status: "EXPIRED" } };
  }

  if (["FAILED", "PAYMENT_FAILED", "REJECTED"].includes(rawEvent)) {
    if (!txRow.appliedPaymentId) {
      await prisma.paymentTransaction.updateMany({
        where: { id: txRow.id, appliedPaymentId: null, status: PaymentTransactionStatus.PENDING },
        data: {
          status: PaymentTransactionStatus.FAILED,
          rawPayload: payload as Prisma.InputJsonValue,
        },
      });
    }
    return { statusCode: 200, body: { success: true, orderId, status: "FAILED" } };
  }

  await prisma.paymentTransaction.update({
    where: { id: txRow.id },
    data: { rawPayload: payload as Prisma.InputJsonValue },
  });
  return { statusCode: 200, body: { success: true, orderId, ignoredEvent: rawEvent } };
}

export async function processPaylumaMemberWebhook(
  rawBody: string,
  headers: Headers,
  provider?: PaylumaSaasProvider,
) {
  const payluma = provider ?? new PaylumaSaasProvider();
  const headerRecord = Object.fromEntries(headers.entries());

  let verified;
  try {
    verified = await payluma.verifyAndParseWebhook({
      rawBody,
      headers: headerRecord,
    });
  } catch (err) {
    if (err instanceof SaasPaymentProviderError || err instanceof SaasPaymentProviderConfigError) {
      return {
        statusCode: err.statusCode,
        body: { success: false, code: err.code, error: err.message },
      };
    }
    throw err;
  }

  const txRow = await prisma.paymentTransaction.findFirst({
    where: { orderId: verified.orderId },
    select: { id: true, status: true, appliedPaymentId: true, amount: true },
  });

  if (!txRow) {
    try {
      const saasResult = await processPaylumaLiveWebhook({
        rawBody,
        headers: headerRecord,
        provider: payluma,
      });
      return { statusCode: 200, body: { success: true, scope: "saas", ...saasResult } };
    } catch (err) {
      if (err instanceof SaasPaymentProviderError && err.code !== "UNKNOWN_ORDER") {
        return {
          statusCode: err.statusCode,
          body: { success: false, scope: "saas", code: err.code, error: err.message },
        };
      }
      return { statusCode: 404, body: { success: false, error: "Order not found" } };
    }
  }

  if (Math.round(Number(txRow.amount) * 100) !== verified.amountPaise) {
    return {
      statusCode: 409,
      body: {
        success: false,
        code: "AMOUNT_MISMATCH",
        error: "Payluma webhook amount does not match member payment order.",
      },
    };
  }

  if (verified.normalizedEvent === "OBSERVED_SUCCESS") {
    const settled = await settleYoupiTransaction({
      orderId: verified.orderId,
      targetStatus: "OBSERVED_SUCCESS",
      utrNumber: verified.utrReference,
      rawPayload: {
        provider: "PAYLUMA",
        rawEvent: verified.rawEventName,
        providerSessionId: verified.providerSessionId,
        utr: verified.utrReference,
      } as Prisma.InputJsonValue,
    });
    return { statusCode: 200, body: { success: true, ...settled } };
  }

  if (verified.normalizedEvent === "EXPIRED" || verified.normalizedEvent === "CANCELLED") {
    if (!txRow.appliedPaymentId) {
      await prisma.paymentTransaction.updateMany({
        where: { id: txRow.id, appliedPaymentId: null, status: PaymentTransactionStatus.PENDING },
        data: { status: PaymentTransactionStatus.EXPIRED },
      });
    }
    return { statusCode: 200, body: { success: true, orderId: verified.orderId, status: "EXPIRED" } };
  }

  return {
    statusCode: 200,
    body: { success: true, orderId: verified.orderId, event: verified.rawEventName },
  };
}
