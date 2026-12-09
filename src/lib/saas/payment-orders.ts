import { randomUUID } from "node:crypto";
import {
  Prisma,
  type PrismaClient,
  type SaasPaymentOrder,
  type SaasPaymentOrderStatus,
} from "@prisma/client";
import { prisma as defaultPrisma } from "@/lib/prisma";
import { enforceAccountOperation, evaluateAccountEntitlement } from "./entitlements";
import {
  acquireAccountLimitLockInTx,
  assertOneTime48HourPassEligible,
  requireAccountOwnerOrSuperAdmin,
  SaasSubscriptionError,
} from "./subscriptions";
import { TRIAL_PRO_48H_SLUG } from "../../../prisma/seed-gymos";
import {
  isValidPaymentOrderTransition,
  OPEN_SAAS_PAYMENT_ORDER_STATUSES,
  SaasPaymentProviderError,
  type NormalizedProviderWebhookEvent,
  type SaasPaymentProviderAdapter,
  type SaasPaymentProviderName,
} from "./payment-provider";
import { getYoupiPgPublicLiveStatus } from "./youpi-pg/config";
import { YoupiPgLiveProvider, YoupiPgSandboxProvider } from "./youpi-pg/provider";
import { isPaylumaConfigured, PaylumaSaasProvider } from "./payluma/provider";
import { readEnvVar } from "../prisma-env";
import { emitSaasLifecycleNotification } from "./notifications";
import { UTR_FORMAT_RE } from "./upi-payments";

const SANDBOX_ORDER_TTL_MS = 15 * 60 * 1000;

export class SaasPaymentOrderError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = "SaasPaymentOrderError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export type SaasPaymentOrderEventDTO = {
  id: string;
  eventType: string;
  fromStatus: SaasPaymentOrderStatus | null;
  toStatus: SaasPaymentOrderStatus | null;
  deliveryId: string | null;
  signatureVerified: boolean;
  reason: string | null;
  createdAt: string;
};

export type SaasPaymentOrderDTO = {
  id: string;
  accountId: string;
  planId: string;
  planSlug: string;
  planName: string;
  provider: string;
  isSandbox: boolean;
  status: SaasPaymentOrderStatus;
  settlementState: string;
  expectedAmountInr: number;
  expectedAmountPaise: number;
  currency: string;
  receivingAccountRef: string | null;
  providerSessionId: string | null;
  providerMethod: string | null;
  utrReference: string | null;
  checkoutUrl: string | null;
  expiresAt: string | null;
  reconciledAt: string | null;
  reconciliationNotes: string | null;
  verifiedAt: string | null;
  decisionReason: string | null;
  createdAt: string;
  events: SaasPaymentOrderEventDTO[];
};

async function readDbNow(tx: Prisma.TransactionClient): Promise<Date> {
  if (typeof tx.$queryRaw === "function") {
    try {
      const rows = await tx.$queryRaw<Array<{ dbNow: Date }>>(
        Prisma.sql`SELECT date_trunc('milliseconds', NOW())::timestamptz AS "dbNow"`,
      );
      if (rows?.[0]?.dbNow) return new Date(rows[0].dbNow);
    } catch {
      // Mocked Prisma test fallback
    }
  }
  return new Date();
}

async function acquireOrderLockInTx(
  tx: Prisma.TransactionClient,
  scopeKey: string,
): Promise<void> {
  if (typeof tx.$executeRaw === "function") {
    try {
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${scopeKey}))`,
      );
    } catch {
      // Mocked unit test fallback
    }
  }
}

function isOrderUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

function toOrderDto(
  row: SaasPaymentOrder & {
    SaasPlan?: { slug: string; name: string } | null;
    Events?: Array<{
      id: string;
      eventType: string;
      fromStatus: SaasPaymentOrderStatus | null;
      toStatus: SaasPaymentOrderStatus | null;
      deliveryId: string | null;
      signatureVerified: boolean;
      reason: string | null;
      createdAt: Date;
    }>;
  },
): SaasPaymentOrderDTO {
  return {
    id: row.id,
    accountId: row.accountId,
    planId: row.planId,
    planSlug: row.SaasPlan?.slug ?? "",
    planName: row.SaasPlan?.name ?? "",
    provider: row.provider,
    isSandbox: row.isSandbox,
    status: row.status,
    settlementState: row.settlementState,
    expectedAmountInr: Number(row.expectedAmountInr),
    expectedAmountPaise: row.expectedAmountPaise,
    currency: row.currency,
    receivingAccountRef: row.receivingAccountRef,
    providerSessionId: row.providerSessionId,
    providerMethod: row.providerMethod,
    utrReference: row.utrReference,
    checkoutUrl: row.checkoutUrl,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    reconciledAt: row.reconciledAt?.toISOString() ?? null,
    reconciliationNotes: row.reconciliationNotes,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    decisionReason: row.decisionReason,
    createdAt: row.createdAt.toISOString(),
    events: (row.Events ?? []).map((ev) => ({
      id: ev.id,
      eventType: ev.eventType,
      fromStatus: ev.fromStatus,
      toStatus: ev.toStatus,
      deliveryId: ev.deliveryId,
      signatureVerified: ev.signatureVerified,
      reason: ev.reason,
      createdAt: ev.createdAt.toISOString(),
    })),
  };
}

/**
 * Pure fulfillment eligibility invariant:
 * - Never fulfills sandbox orders into live commercial subscriptions.
 * - Never fulfills OBSERVED_SUCCESS or unreconciled orders.
 * - Requires independent reconciliation + active non-self Super Admin authorization.
 */
export function isOrderEligibleForLiveFulfillment(
  order: Pick<
    SaasPaymentOrder,
    "isSandbox" | "status" | "reconciledAt" | "reconciledByUserId" | "createdByUserId"
  >,
  actor: { id: string; isActive: boolean; isSuperAdmin: boolean } | null | undefined,
): { eligible: boolean; reason: string } {
  if (order.isSandbox) {
    return {
      eligible: false,
      reason: "Sandbox payment orders cannot activate live commercial subscriptions",
    };
  }
  if (!actor || !actor.isActive || !actor.isSuperAdmin) {
    return {
      eligible: false,
      reason: "Active Super Admin authorization is required",
    };
  }
  if (order.createdByUserId && order.createdByUserId === actor.id) {
    return {
      eligible: false,
      reason: "Order submitter cannot self-approve fulfillment",
    };
  }
  if (order.status !== "RECONCILED") {
    return {
      eligible: false,
      reason: `Order status '${order.status}' is not RECONCILED; unverified or observed payments cannot fulfill`,
    };
  }
  if (!order.reconciledAt || !order.reconciledByUserId) {
    return {
      eligible: false,
      reason: "Independent reconciliation timestamp and actor are missing",
    };
  }
  return { eligible: true, reason: "ELIGIBLE" };
}

export async function createSandboxSaasOrder(params: {
  accountId: string;
  actorUserId: string;
  planIdentifier: string;
  returnUrl?: string | null;
  prismaClient?: PrismaClient;
  provider?: SaasPaymentProviderAdapter;
}): Promise<SaasPaymentOrderDTO> {
  const db = params.prismaClient ?? defaultPrisma;
  const provider = params.provider ?? new YoupiPgSandboxProvider();

  await requireAccountOwnerOrSuperAdmin({
    accountId: params.accountId,
    actorUserId: params.actorUserId,
    prismaClient: db,
  });

  const entitlement = await evaluateAccountEntitlement({
    accountId: params.accountId,
    prismaClient: db,
  });
  if (!entitlement) {
    throw new SaasPaymentOrderError("ACCOUNT_NOT_FOUND", "Workspace account not found", 404);
  }
  if (entitlement.state === "SUSPENDED") {
    throw new SaasPaymentOrderError(
      "ACCOUNT_SUSPENDED",
      "Suspended workspaces cannot start subscription orders. Contact support.",
      403,
    );
  }

  const blocked = await enforceAccountOperation({
    accountId: params.accountId,
    category: "BILLING",
    prismaClient: db,
  });
  if (blocked) {
    throw new SaasPaymentOrderError(
      "BILLING_BLOCKED",
      "Workspace account is suspended or ineligible for billing",
      blocked.status,
    );
  }

  // Validate provider config before creating DB records
  const mode =
    provider instanceof YoupiPgSandboxProvider
      ? provider.getSandboxMode()
      : "sandbox-http";
  const isLocalStub = mode === "sandbox-stub";

  let createdOrder: SaasPaymentOrder & {
    SaasPlan: { id: string; slug: string; name: string };
    Events?: Array<{
      id: string;
      eventType: string;
      fromStatus: SaasPaymentOrderStatus | null;
      toStatus: SaasPaymentOrderStatus | null;
      deliveryId: string | null;
      signatureVerified: boolean;
      reason: string | null;
      createdAt: Date;
    }>;
  };

  try {
    createdOrder = await db.$transaction(async (tx) => {
      await acquireOrderLockInTx(tx, `saas_order:${params.accountId}`);
      const dbNow = await readDbNow(tx);

      const plan = await tx.saasPlan.findFirst({
        where: {
          OR: [{ id: params.planIdentifier }, { slug: params.planIdentifier }],
        },
      });
      if (
        !plan ||
        !plan.isActive ||
        plan.slug === TRIAL_PRO_48H_SLUG ||
        Number(plan.priceInr) <= 1
      ) {
        throw new SaasPaymentOrderError(
          "INVALID_PLAN",
          "Selected commercial plan is unavailable",
          400,
        );
      }

      await assertOneTime48HourPassEligible({
        accountId: params.accountId,
        planSlug: plan.slug,
        prismaClient: tx as unknown as PrismaClient,
      });

      // M-3: Enforce authoritative DB capacity limits inside the locked transaction
      if (plan.maxLocations !== null && typeof tx.gym?.count === "function") {
        await acquireAccountLimitLockInTx(tx, params.accountId, "locations");
        const gymCount = await tx.gym.count({ where: { accountId: params.accountId } });
        if (gymCount > plan.maxLocations) {
          throw new SaasPaymentOrderError(
            "PLAN_LIMIT_EXCEEDED",
            `Cannot select ${plan.name} (max ${plan.maxLocations} location) while workspace has ${gymCount} locations.`,
            409,
          );
        }
      }
      if (plan.maxMembers !== null && typeof tx.member?.count === "function") {
        await acquireAccountLimitLockInTx(tx, params.accountId, "members");
        const memberCount = await tx.member.count({
          where: { Gym: { accountId: params.accountId }, deletedAt: null },
        });
        if (memberCount > plan.maxMembers) {
          throw new SaasPaymentOrderError(
            "PLAN_LIMIT_EXCEEDED",
            `Cannot select ${plan.name} (max ${plan.maxMembers} members) while workspace has ${memberCount} active members.`,
            409,
          );
        }
      }

      // Expire timed-out CREATED/PENDING orders cleanly before checking open orders
      const openOrder = await tx.saasPaymentOrder.findFirst({
        where: {
          accountId: params.accountId,
          status: { in: [...OPEN_SAAS_PAYMENT_ORDER_STATUSES] },
        },
        orderBy: { createdAt: "desc" },
      });

      if (openOrder) {
        const isTimedOut =
          (openOrder.status === "CREATED" || openOrder.status === "PENDING") &&
          openOrder.expiresAt !== null &&
          openOrder.expiresAt.getTime() <= dbNow.getTime();
        if (isTimedOut) {
          const expiredRes = await tx.saasPaymentOrder.updateMany({
            where: { id: openOrder.id, status: openOrder.status },
            data: {
              status: "EXPIRED",
              settlementState: "NOT_RECONCILED",
              lastEventAt: dbNow,
            },
          });
          if (expiredRes.count === 1) {
            await tx.saasPaymentOrderEvent.create({
              data: {
                orderId: openOrder.id,
                accountId: params.accountId,
                provider: openOrder.provider,
                eventType: "ORDER_EXPIRED_BEFORE_RETRY",
                fromStatus: openOrder.status,
                toStatus: "EXPIRED",
                eventTimestamp: dbNow,
                actorUserId: params.actorUserId,
                reason: "Previous sandbox order window expired before retry",
              },
            });
          }
        } else {
          throw new SaasPaymentOrderError(
            "OPEN_SANDBOX_ORDER_EXISTS",
            `An active or awaiting-reconciliation sandbox order (${openOrder.status}) already exists for this workspace.`,
            409,
          );
        }
      }

      const amountInr = Number(plan.priceInr);
      const amountPaise = Math.round(amountInr * 100);
      const expiresAt = new Date(dbNow.getTime() + SANDBOX_ORDER_TTL_MS);
      const idempotencyKey = `gymos_sbx_${params.accountId}_${randomUUID()}`;

      // When running offline sandbox-stub without external HTTP calls, bind atomically in TX1
      const initialStubResult = isLocalStub
        ? await provider.createSandboxOrder({
            orderId: idempotencyKey,
            accountId: params.accountId,
            planSlug: plan.slug,
            planName: plan.name,
            amountInr,
            amountPaise,
            currency: "INR",
            idempotencyKey,
            returnUrl: params.returnUrl,
          })
        : null;

      const order = await tx.saasPaymentOrder.create({
        data: {
          accountId: params.accountId,
          planId: plan.id,
          createdByUserId: params.actorUserId,
          provider: provider.providerName,
          isSandbox: true,
          status: initialStubResult ? "PENDING" : "CREATED",
          expectedAmountInr: plan.priceInr,
          expectedAmountPaise: amountPaise,
          currency: "INR",
          idempotencyKey,
          providerSessionId: initialStubResult?.providerSessionId ?? null,
          providerMethod: initialStubResult?.providerMethod ?? null,
          receivingAccountRef: initialStubResult?.receivingAccountRef ?? null,
          checkoutUrl: initialStubResult?.checkoutUrl ?? null,
          settlementState: "NOT_RECONCILED",
          expiresAt,
        },
        include: {
          SaasPlan: { select: { id: true, slug: true, name: true } },
          Events: { orderBy: { createdAt: "desc" }, take: 15 },
        },
      });

      await tx.saasPaymentOrderEvent.create({
        data: {
          orderId: order.id,
          accountId: params.accountId,
          provider: provider.providerName,
          eventType: initialStubResult ? "ORDER_CREATED_SANDBOX_STUB" : "ORDER_CREATED",
          fromStatus: null,
          toStatus: order.status,
          eventTimestamp: dbNow,
          actorUserId: params.actorUserId,
          reason: "Sandbox payment order initialized in GymOS",
          summaryJson: {
            planSlug: plan.slug,
            amountPaise,
            isSandbox: true,
            ...(initialStubResult
              ? { providerSessionId: initialStubResult.providerSessionId }
              : {}),
          },
        },
      });

      return order;
    });
  } catch (err) {
    if (
      err instanceof SaasPaymentOrderError ||
      err instanceof SaasSubscriptionError ||
      err instanceof SaasPaymentProviderError
    ) {
      throw err;
    }
    if (isOrderUniqueViolation(err)) {
      throw new SaasPaymentOrderError(
        "OPEN_SANDBOX_ORDER_EXISTS",
        "An open sandbox payment order already exists for this workspace.",
        409,
      );
    }
    throw err;
  }

  // If atomically bound in TX1 (sandbox-stub), return immediately with zero race window
  if (createdOrder.status === "PENDING" && createdOrder.providerSessionId) {
    const hydrated = await db.saasPaymentOrder.findUniqueOrThrow({
      where: { id: createdOrder.id },
      include: {
        SaasPlan: { select: { slug: true, name: true } },
        Events: { orderBy: { createdAt: "desc" }, take: 15 },
      },
    });
    return toOrderDto(hydrated);
  }

  // External HTTP sandbox provider call outside DB TX, followed by atomic conditional bind
  try {
    const providerResult = await provider.createSandboxOrder({
      orderId: createdOrder.id,
      accountId: createdOrder.accountId,
      planSlug: createdOrder.SaasPlan.slug,
      planName: createdOrder.SaasPlan.name,
      amountInr: Number(createdOrder.expectedAmountInr),
      amountPaise: createdOrder.expectedAmountPaise,
      currency: "INR",
      idempotencyKey: createdOrder.idempotencyKey,
      returnUrl: params.returnUrl,
    });

    const updated = await db.$transaction(async (tx) => {
      await acquireOrderLockInTx(tx, `saas_order_webhook:${createdOrder.id}`);
      const bound = await tx.saasPaymentOrder.updateMany({
        where: {
          id: createdOrder.id,
          status: "CREATED",
          providerSessionId: null,
        },
        data: {
          status: "PENDING",
          providerSessionId: providerResult.providerSessionId,
          providerMethod: providerResult.providerMethod,
          receivingAccountRef: providerResult.receivingAccountRef,
          checkoutUrl: providerResult.checkoutUrl,
        },
      });
      if (bound.count !== 1) {
        throw new SaasPaymentOrderError(
          "CONCURRENT_ORDER_BIND_CONFLICT",
          "Order state changed concurrently before provider session could be bound",
          409,
        );
      }

      await tx.saasPaymentOrderEvent.create({
        data: {
          orderId: createdOrder.id,
          accountId: createdOrder.accountId,
          provider: provider.providerName,
          eventType: `PROVIDER_SESSION_${providerResult.mode.toUpperCase().replace(/-/g, "_")}`,
          fromStatus: "CREATED",
          toStatus: "PENDING",
          actorUserId: params.actorUserId,
          reason: "Sandbox provider session registered without live fulfillment",
          summaryJson: {
            providerSessionId: providerResult.providerSessionId,
            mode: providerResult.mode,
          },
        },
      });

      return tx.saasPaymentOrder.findUniqueOrThrow({
        where: { id: createdOrder.id },
        include: {
          SaasPlan: { select: { slug: true, name: true } },
          Events: { orderBy: { createdAt: "desc" }, take: 15 },
        },
      });
    });

    return toOrderDto(updated);
  } catch (err) {
    await db.$transaction(async (tx) => {
      await acquireOrderLockInTx(tx, `saas_order_webhook:${createdOrder.id}`);
      const failedRes = await tx.saasPaymentOrder.updateMany({
        where: { id: createdOrder.id, status: "CREATED" },
        data: {
          status: "FAILED",
          decisionReason:
            err instanceof Error
              ? err.message.slice(0, 300)
              : "Sandbox provider failure",
        },
      });
      if (failedRes.count === 1) {
        await tx.saasPaymentOrderEvent.create({
          data: {
            orderId: createdOrder.id,
            accountId: createdOrder.accountId,
            provider: provider.providerName,
            eventType: "PROVIDER_SESSION_FAILED",
            fromStatus: "CREATED",
            toStatus: "FAILED",
            actorUserId: params.actorUserId,
            reason:
              err instanceof Error
                ? err.message.slice(0, 300)
                : "Sandbox provider failure",
          },
        });
      }
    });
    if (err instanceof SaasPaymentProviderError) {
      throw new SaasPaymentOrderError(err.code, err.message, err.statusCode);
    }
    throw err;
  }
}

export async function listSandboxOrdersForAccount(params: {
  accountId: string;
  prismaClient?: PrismaClient;
}): Promise<SaasPaymentOrderDTO[]> {
  const db = params.prismaClient ?? defaultPrisma;
  const rows = await db.saasPaymentOrder.findMany({
    where: { accountId: params.accountId },
    include: {
      SaasPlan: { select: { slug: true, name: true } },
      Events: { orderBy: { createdAt: "desc" }, take: 10 },
    },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  return rows.map(toOrderDto);
}

export async function processYoupiPgSandboxWebhook(params: {
  rawBody: string;
  headers: Record<string, string | undefined>;
  prismaClient?: PrismaClient;
  provider?: SaasPaymentProviderAdapter;
  nowMs?: number;
}): Promise<{
  accepted: true;
  duplicate: boolean;
  orderId: string;
  previousStatus: SaasPaymentOrderStatus;
  status: SaasPaymentOrderStatus;
  subscriptionActivated: false;
}> {
  const db = params.prismaClient ?? defaultPrisma;
  const provider = params.provider ?? new YoupiPgSandboxProvider();

  const verified = await provider.verifyAndParseWebhook({
    rawBody: params.rawBody,
    headers: params.headers,
    nowMs: params.nowMs,
  });

  return db.$transaction(async (tx) => {
    await acquireOrderLockInTx(tx, `saas_order_webhook:${verified.orderId}`);
    const dbNow = await readDbNow(tx);

    // 1. Idempotent replay check on unique X-Gateway-Delivery-Id
    const existingDelivery = await tx.saasPaymentOrderEvent.findUnique({
      where: { deliveryId: verified.deliveryId },
    });
    if (existingDelivery) {
      const current = await tx.saasPaymentOrder.findUniqueOrThrow({
        where: { id: existingDelivery.orderId },
      });
      return {
        accepted: true as const,
        duplicate: true,
        orderId: current.id,
        previousStatus: current.status,
        status: current.status,
        subscriptionActivated: false as const,
      };
    }

    // 2. Database-authoritative order binding (never trust tenant/amount/session from webhook payload)
    const order = await tx.saasPaymentOrder.findUnique({
      where: { id: verified.orderId },
    });
    if (!order) {
      throw new SaasPaymentProviderError(
        "UNKNOWN_ORDER",
        `Unknown GymOS payment order '${verified.orderId}'`,
        404,
      );
    }

    // H-3: Reject webhook events arriving before providerSessionId has been atomically bound.
    // Never adopt an untrusted paymentId from a webhook onto a CREATED/unbound order.
    if (order.status === "CREATED" || !order.providerSessionId) {
      throw new SaasPaymentProviderError(
        "PROVIDER_SESSION_NOT_BOUND",
        "Payment order session is not yet bound; retry webhook after session registration completes",
        409,
      );
    }

    if (order.providerSessionId !== verified.providerSessionId) {
      await tx.saasPaymentOrderEvent.create({
        data: {
          orderId: order.id,
          accountId: order.accountId,
          provider: verified.provider,
          eventType: "WEBHOOK_REJECTED_SESSION_MISMATCH",
          fromStatus: order.status,
          toStatus: order.status,
          eventTimestamp: verified.eventTimestamp,
          signatureVerified: true,
          reason: "Provider paymentId mismatch against persisted order session",
        },
      });
      throw new SaasPaymentProviderError(
        "PROVIDER_SESSION_MISMATCH",
        "Webhook paymentId does not match order providerSessionId",
        409,
      );
    }

    if (
      order.expectedAmountPaise !== verified.amountPaise ||
      order.currency !== verified.currency
    ) {
      await tx.saasPaymentOrderEvent.create({
        data: {
          orderId: order.id,
          accountId: order.accountId,
          provider: verified.provider,
          eventType: "WEBHOOK_REJECTED_AMOUNT_MISMATCH",
          fromStatus: order.status,
          toStatus: order.status,
          eventTimestamp: verified.eventTimestamp,
          signatureVerified: true,
          reason: "Webhook amount or currency mismatched expected order amount",
          summaryJson: {
            expectedAmountPaise: order.expectedAmountPaise,
            receivedAmountPaise: verified.amountPaise,
          },
        },
      });
      throw new SaasPaymentProviderError(
        "AMOUNT_MISMATCH",
        "Webhook amount or currency does not match expected order",
        409,
      );
    }

    let nextStatus: SaasPaymentOrderStatus = order.status;
    let nextSettlementState = order.settlementState;

    if (verified.normalizedEvent === "OBSERVED_SUCCESS") {
      if (order.status === "PENDING") {
        nextStatus = "OBSERVED_SUCCESS";
        nextSettlementState = "OBSERVED_NOT_SETTLED";
      }
    } else if (
      verified.normalizedEvent === "MANUAL_REVIEW" ||
      verified.normalizedEvent === "PROVIDER_RECONCILED_CLAIM" ||
      verified.normalizedEvent === "COUNTER_OR_NON_UPI"
    ) {
      // Never mark RECONCILED or VERIFIED from webhook/observer claims alone.
      if (order.status === "PENDING" || order.status === "OBSERVED_SUCCESS") {
        nextStatus = "RECONCILIATION_REQUIRED";
        nextSettlementState = "RECONCILED_CLAIM_UNVERIFIED";
      }
    } else if (
      verified.normalizedEvent === "FAILED" ||
      verified.normalizedEvent === "EXPIRED" ||
      verified.normalizedEvent === "CANCELLED"
    ) {
      if (order.status === "PENDING") {
        nextStatus = verified.normalizedEvent;
        nextSettlementState = "NOT_RECONCILED";
      }
    }

    if (
      nextStatus !== order.status &&
      !isValidPaymentOrderTransition(order.status, nextStatus)
    ) {
      throw new SaasPaymentProviderError(
        "INVALID_STATE_TRANSITION",
        `Invalid order state transition ${order.status} -> ${nextStatus}`,
        409,
      );
    }

    const updatedRes = await tx.saasPaymentOrder.updateMany({
      where: {
        id: order.id,
        status: order.status,
        providerSessionId: order.providerSessionId,
      },
      data: {
        status: nextStatus,
        settlementState: nextSettlementState,
        providerMethod: order.providerMethod ?? verified.method,
        utrReference: order.utrReference ?? verified.utrReference,
        lastEventAt: dbNow,
      },
    });
    if (updatedRes.count !== 1) {
      throw new SaasPaymentProviderError(
        "CONCURRENT_ORDER_MODIFICATION",
        "Payment order changed concurrently during webhook processing",
        409,
      );
    }

    try {
      await tx.saasPaymentOrderEvent.create({
        data: {
          orderId: order.id,
          accountId: order.accountId,
          provider: verified.provider,
          deliveryId: verified.deliveryId,
          eventType: `WEBHOOK_${verified.rawEventName}`,
          fromStatus: order.status,
          toStatus: nextStatus,
          eventTimestamp: verified.eventTimestamp,
          signatureVerified: true,
          reason:
            nextStatus === "OBSERVED_SUCCESS" ||
            nextStatus === "RECONCILIATION_REQUIRED"
              ? "Webhook recorded non-authoritative provider observation; independent bank reconciliation required before settlement."
              : nextStatus === order.status
                ? `Ignored/no-op webhook ${verified.rawEventName} while order is ${order.status}`
                : `Processed webhook outcome ${verified.rawEventName}`,
          summaryJson: {
            rawEvent: verified.rawEventName,
            settlementClaim: verified.settlementClaim,
            method: verified.method,
            hasUtr: Boolean(verified.utrReference),
            subscriptionActivated: false,
          },
        },
      });
    } catch (err) {
      if (isOrderUniqueViolation(err)) {
        return {
          accepted: true as const,
          duplicate: true,
          orderId: order.id,
          previousStatus: order.status,
          status: order.status,
          subscriptionActivated: false as const,
        };
      }
      throw err;
    }

    return {
      accepted: true as const,
      duplicate: false,
      orderId: order.id,
      previousStatus: order.status,
      status: nextStatus,
      subscriptionActivated: false as const,
    };
  });
}

async function assertSuperAdminActor(
  tx: Prisma.TransactionClient,
  actorUserId: string,
) {
  if (!actorUserId) {
    throw new SaasPaymentOrderError("UNAUTHORIZED", "Authentication required", 403);
  }
  const actor = await tx.user.findUnique({
    where: { id: actorUserId },
    select: { id: true, isActive: true, isSuperAdmin: true },
  });
  if (!actor || !actor.isActive || !actor.isSuperAdmin) {
    throw new SaasPaymentOrderError(
      "FORBIDDEN",
      "Only an active Super Admin can reconcile or decide SaaS payment orders",
      403,
    );
  }
  return actor;
}

export async function reconcileSandboxOrderBySuperAdmin(params: {
  orderId: string;
  actorUserId: string;
  utrReference: string;
  reason: string;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  const utr = params.utrReference.trim().toUpperCase();
  const reason = params.reason.trim();
  if (!UTR_FORMAT_RE.test(utr)) {
    throw new SaasPaymentOrderError(
      "INVALID_UTR",
      "Valid 10-32 character alphanumeric bank UTR reference is required for reconciliation",
      400,
    );
  }
  if (reason.length < 5) {
    throw new SaasPaymentOrderError(
      "REASON_REQUIRED",
      "Independent reconciliation reason (at least 5 characters) is required",
      400,
    );
  }

  let utrMismatchDetected = false;

  try {
    const result = await db.$transaction(async (tx) => {
      await acquireOrderLockInTx(tx, `saas_order_decision:${params.orderId}`);
      const actor = await assertSuperAdminActor(tx, params.actorUserId);
      const dbNow = await readDbNow(tx);

      const order = await tx.saasPaymentOrder.findUnique({
        where: { id: params.orderId },
      });
      if (!order) {
        throw new SaasPaymentOrderError("NOT_FOUND", "Payment order not found", 404);
      }
      if (order.createdByUserId && order.createdByUserId === actor.id) {
        throw new SaasPaymentOrderError(
          "SELF_APPROVAL_FORBIDDEN",
          "Order creator cannot reconcile their own SaaS payment order",
          403,
        );
      }
      if (
        order.status !== "OBSERVED_SUCCESS" &&
        order.status !== "RECONCILIATION_REQUIRED"
      ) {
        throw new SaasPaymentOrderError(
          "INVALID_RECONCILIATION_STATE",
          `Cannot reconcile order in status '${order.status}'`,
          409,
        );
      }

      // M-4: If webhook already recorded a UTR and Super Admin enters a different UTR,
      // never overwrite silently. Flag for manual investigation, audit both, and return 409.
      const existingUtr = order.utrReference?.trim().toUpperCase() ?? null;
      if (existingUtr && existingUtr !== utr) {
        const flagged = await tx.saasPaymentOrder.updateMany({
          where: { id: order.id, status: order.status },
          data: {
            status: "RECONCILIATION_REQUIRED",
            settlementState: "UTR_MISMATCH_INVESTIGATION",
            reconciliationNotes: `UTR mismatch flagged: ${reason}`,
            lastEventAt: dbNow,
          },
        });
        if (flagged.count !== 1) {
          throw new SaasPaymentOrderError(
            "CONCURRENT_ORDER_MODIFICATION",
            "Order changed concurrently during UTR mismatch check",
            409,
          );
        }

        await tx.saasPaymentOrderEvent.create({
          data: {
            orderId: order.id,
            accountId: order.accountId,
            provider: order.provider,
            eventType: "SUPER_ADMIN_UTR_MISMATCH_DETECTED",
            fromStatus: order.status,
            toStatus: "RECONCILIATION_REQUIRED",
            eventTimestamp: dbNow,
            actorUserId: actor.id,
            reason,
            summaryJson: {
              observedUtr: existingUtr,
              submittedReconciliationUtr: utr,
              subscriptionActivated: false,
            },
          },
        });

        await tx.auditLog.create({
          data: {
            userId: actor.id,
            action: "saas_sandbox_order_utr_mismatch",
            entityType: "SaasPaymentOrder",
            entityId: order.id,
            details: {
              accountId: order.accountId,
              observedUtr: existingUtr,
              submittedReconciliationUtr: utr,
              reason,
              subscriptionActivated: false,
            },
          },
        });

        utrMismatchDetected = true;
        return null;
      }

      const updatedRes = await tx.saasPaymentOrder.updateMany({
        where: {
          id: order.id,
          status: { in: ["OBSERVED_SUCCESS", "RECONCILIATION_REQUIRED"] },
        },
        data: {
          status: "RECONCILED",
          settlementState: "RECONCILED",
          utrReference: existingUtr ?? utr,
          reconciledAt: dbNow,
          reconciledByUserId: actor.id,
          reconciliationNotes: reason,
          lastEventAt: dbNow,
        },
      });
      if (updatedRes.count !== 1) {
        throw new SaasPaymentOrderError(
          "CONCURRENT_ORDER_MODIFICATION",
          "Order was already reconciled or modified concurrently",
          409,
        );
      }

      await tx.saasPaymentOrderEvent.create({
        data: {
          orderId: order.id,
          accountId: order.accountId,
          provider: order.provider,
          eventType: "SUPER_ADMIN_RECONCILED",
          fromStatus: order.status,
          toStatus: "RECONCILED",
          eventTimestamp: dbNow,
          actorUserId: actor.id,
          reason,
          summaryJson: {
            utrReference: utr,
            isSandbox: order.isSandbox,
            subscriptionActivated: false,
          },
        },
      });

      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: "saas_sandbox_order_reconciled",
          entityType: "SaasPaymentOrder",
          entityId: order.id,
          details: {
            accountId: order.accountId,
            utrReference: utr,
            reason,
            isSandbox: order.isSandbox,
            subscriptionActivated: false,
          },
        },
      });

      const hydrated = await tx.saasPaymentOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: {
          SaasPlan: { select: { id: true, slug: true, name: true } },
          Events: { orderBy: { createdAt: "desc" }, take: 10 },
        },
      });
      return toOrderDto(hydrated);
    });

    if (utrMismatchDetected || !result) {
      throw new SaasPaymentOrderError(
        "UTR_MISMATCH",
        "Submitted bank UTR does not match webhook-observed UTR; order marked for manual investigation.",
        409,
      );
    }

    return result;
  } catch (err) {
    if (err instanceof SaasPaymentOrderError) throw err;
    if (isOrderUniqueViolation(err)) {
      throw new SaasPaymentOrderError(
        "DUPLICATE_SETTLED_UTR",
        "This bank UTR reference is already linked to another reconciled or verified payment order.",
        409,
      );
    }
    throw err;
  }
}

export async function decideSandboxOrderBySuperAdmin(params: {
  orderId: string;
  actorUserId: string;
  decision: "VERIFY_SANDBOX" | "REJECT";
  reason: string;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  const reason = params.reason.trim();
  if (reason.length < 5) {
    throw new SaasPaymentOrderError(
      "REASON_REQUIRED",
      "A non-empty audit reason (at least 5 characters) is required",
      400,
    );
  }

  return db.$transaction(async (tx) => {
    await acquireOrderLockInTx(tx, `saas_order_decision:${params.orderId}`);
    const actor = await assertSuperAdminActor(tx, params.actorUserId);
    const dbNow = await readDbNow(tx);

    const order = await tx.saasPaymentOrder.findUnique({
      where: { id: params.orderId },
    });
    if (!order) {
      throw new SaasPaymentOrderError("NOT_FOUND", "Payment order not found", 404);
    }
    if (order.createdByUserId && order.createdByUserId === actor.id) {
      throw new SaasPaymentOrderError(
        "SELF_APPROVAL_FORBIDDEN",
        "Order creator cannot approve or decide their own payment order",
        403,
      );
    }

    const targetStatus: SaasPaymentOrderStatus =
      params.decision === "VERIFY_SANDBOX" ? "VERIFIED" : "REJECTED";

    if (!isValidPaymentOrderTransition(order.status, targetStatus)) {
      throw new SaasPaymentOrderError(
        "INVALID_DECISION_STATE",
        `Cannot transition order from '${order.status}' to '${targetStatus}'`,
        409,
      );
    }

    if (params.decision === "VERIFY_SANDBOX") {
      if (!order.reconciledAt || !order.reconciledByUserId) {
        throw new SaasPaymentOrderError(
          "RECONCILIATION_REQUIRED",
          "Order must be independently reconciled before verification",
          409,
        );
      }
    }

    const updatedRes = await tx.saasPaymentOrder.updateMany({
      where:
        params.decision === "VERIFY_SANDBOX"
          ? {
              id: order.id,
              status: "RECONCILED",
              reconciledAt: { not: null },
              reconciledByUserId: { not: null },
            }
          : {
              id: order.id,
              status: order.status,
            },
      data: {
        status: targetStatus,
        verifiedAt: dbNow,
        verifiedByUserId: actor.id,
        decisionReason: reason,
        lastEventAt: dbNow,
        // Sandbox orders NEVER activate live commercial subscriptions.
        activatedSubscriptionId: null,
      },
    });

    if (updatedRes.count !== 1) {
      throw new SaasPaymentOrderError(
        "CONCURRENT_ORDER_MODIFICATION",
        "Payment order was already decided or modified concurrently",
        409,
      );
    }

    await tx.saasPaymentOrderEvent.create({
      data: {
        orderId: order.id,
        accountId: order.accountId,
        provider: order.provider,
        eventType:
          params.decision === "VERIFY_SANDBOX"
            ? "SUPER_ADMIN_VERIFIED_SANDBOX"
            : "SUPER_ADMIN_REJECTED",
        fromStatus: order.status,
        toStatus: targetStatus,
        eventTimestamp: dbNow,
        actorUserId: actor.id,
        reason,
        summaryJson: {
          isSandbox: order.isSandbox,
          subscriptionActivated: false,
        },
      },
    });

    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action:
          params.decision === "VERIFY_SANDBOX"
            ? "saas_sandbox_order_verified"
            : "saas_sandbox_order_rejected",
        entityType: "SaasPaymentOrder",
        entityId: order.id,
        details: {
          accountId: order.accountId,
          reason,
          isSandbox: order.isSandbox,
          subscriptionActivated: false,
        },
      },
    });

    const hydrated = await tx.saasPaymentOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: {
        SaasPlan: { select: { slug: true, name: true } },
        Events: { orderBy: { createdAt: "desc" }, take: 10 },
      },
    });

    return {
      order: toOrderDto(hydrated),
      subscriptionActivated: false as const,
    };
  });
}

export async function listSandboxOrdersForPlatform(params: {
  page: number;
  limit: number;
  skip: number;
  status?: SaasPaymentOrderStatus;
  q?: string;
  prismaClient?: PrismaClient;
}) {
  const db = params.prismaClient ?? defaultPrisma;
  const where: Prisma.SaasPaymentOrderWhereInput = {
    ...(params.status ? { status: params.status } : {}),
    ...(params.q
      ? {
          OR: [
            { id: { contains: params.q, mode: "insensitive" } },
            { providerSessionId: { contains: params.q, mode: "insensitive" } },
            { utrReference: { contains: params.q, mode: "insensitive" } },
            { Account: { name: { contains: params.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    db.saasPaymentOrder.findMany({
      where,
      skip: params.skip,
      take: params.limit,
      orderBy: { createdAt: "desc" },
      include: {
        Account: { select: { id: true, name: true, status: true } },
        SaasPlan: { select: { slug: true, name: true } },
        Events: { orderBy: { createdAt: "desc" }, take: 8 },
      },
    }),
    db.saasPaymentOrder.count({ where }),
  ]);

  return {
    items: items.map((row) => ({
      ...toOrderDto(row),
      account: row.Account,
    })),
    pagination: {
      page: params.page,
      limit: params.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / params.limit)),
    },
  };
}

function resolvePublicSiteOrigin(returnUrl?: string | null): string | null {
  const candidates = [
    returnUrl ?? undefined,
    readEnvVar("NEXTAUTH_URL"),
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate.trim());
      if (parsed.protocol === "https:" && parsed.hostname !== "localhost") {
        return parsed.origin;
      }
    } catch {
      // Ignore invalid candidates
    }
  }
  return null;
}

/**
 * Live Instant UPI Checkout Order Creation (Payluma / YouPI-PG).
 * Creates an `isSandbox: false` SaasPaymentOrder bound to the gateway session and checkoutUrl.
 */
export async function createLiveYoupiSaasOrder(params: {
  accountId: string;
  actorUserId: string;
  planIdentifier: string;
  returnUrl?: string | null;
  prismaClient?: PrismaClient;
  provider?: YoupiPgLiveProvider | PaylumaSaasProvider;
}): Promise<SaasPaymentOrderDTO> {
  const db = params.prismaClient ?? defaultPrisma;
  const provider =
    params.provider ??
    (isPaylumaConfigured() ? new PaylumaSaasProvider() : new YoupiPgLiveProvider());

  await requireAccountOwnerOrSuperAdmin({
    accountId: params.accountId,
    actorUserId: params.actorUserId,
    prismaClient: db,
  });

  const entitlement = await evaluateAccountEntitlement({
    accountId: params.accountId,
    prismaClient: db,
  });
  if (!entitlement) {
    throw new SaasPaymentOrderError("ACCOUNT_NOT_FOUND", "Workspace account not found", 404);
  }
  if (entitlement.state === "SUSPENDED") {
    throw new SaasPaymentOrderError(
      "ACCOUNT_SUSPENDED",
      "Suspended workspaces cannot start subscription orders. Contact support.",
      403,
    );
  }

  const blocked = await enforceAccountOperation({
    accountId: params.accountId,
    category: "BILLING",
    prismaClient: db,
  });
  if (blocked) {
    throw new SaasPaymentOrderError(
      "BILLING_BLOCKED",
      "Workspace account is suspended or ineligible for billing",
      blocked.status,
    );
  }

  // Validate live provider config before mutating DB.
  let reusableOrder: SaasPaymentOrderDTO | null = null;
  let createdOrder: SaasPaymentOrder & {
    SaasPlan: { id: string; slug: string; name: string };
    Events?: Array<{
      id: string;
      eventType: string;
      fromStatus: SaasPaymentOrderStatus | null;
      toStatus: SaasPaymentOrderStatus | null;
      deliveryId: string | null;
      signatureVerified: boolean;
      reason: string | null;
      createdAt: Date;
    }>;
  };

  try {
    createdOrder = await db.$transaction(async (tx) => {
      await acquireOrderLockInTx(tx, `saas_order:${params.accountId}`);
      const dbNow = await readDbNow(tx);

      const plan = await tx.saasPlan.findFirst({
        where: {
          OR: [{ id: params.planIdentifier }, { slug: params.planIdentifier }],
        },
      });
      if (
        !plan ||
        !plan.isActive ||
        plan.slug === TRIAL_PRO_48H_SLUG ||
        Number(plan.priceInr) <= 1
      ) {
        throw new SaasPaymentOrderError(
          "INVALID_PLAN",
          "Selected commercial plan is unavailable",
          400,
        );
      }

      await assertOneTime48HourPassEligible({
        accountId: params.accountId,
        planSlug: plan.slug,
        prismaClient: tx as unknown as PrismaClient,
      });

      if (plan.maxLocations !== null && typeof tx.gym?.count === "function") {
        await acquireAccountLimitLockInTx(tx, params.accountId, "locations");
        const gymCount = await tx.gym.count({ where: { accountId: params.accountId } });
        if (gymCount > plan.maxLocations) {
          throw new SaasPaymentOrderError(
            "PLAN_LIMIT_EXCEEDED",
            `Cannot select ${plan.name} (max ${plan.maxLocations} location) while workspace has ${gymCount} locations.`,
            409,
          );
        }
      }
      if (plan.maxMembers !== null && typeof tx.member?.count === "function") {
        await acquireAccountLimitLockInTx(tx, params.accountId, "members");
        const memberCount = await tx.member.count({
          where: { Gym: { accountId: params.accountId }, deletedAt: null },
        });
        if (memberCount > plan.maxMembers) {
          throw new SaasPaymentOrderError(
            "PLAN_LIMIT_EXCEEDED",
            `Cannot select ${plan.name} (max ${plan.maxMembers} members) while workspace has ${memberCount} active members.`,
            409,
          );
        }
      }

      const openOrder = await tx.saasPaymentOrder.findFirst({
        where: {
          accountId: params.accountId,
          isSandbox: false,
          status: { in: [...OPEN_SAAS_PAYMENT_ORDER_STATUSES] },
        },
        include: {
          SaasPlan: { select: { id: true, slug: true, name: true } },
          Events: { orderBy: { createdAt: "desc" }, take: 10 },
        },
        orderBy: { createdAt: "desc" },
      });

      if (openOrder) {
        const isTimedOut =
          (openOrder.status === "CREATED" || openOrder.status === "PENDING") &&
          openOrder.expiresAt !== null &&
          openOrder.expiresAt.getTime() <= dbNow.getTime();
        if (isTimedOut) {
          const expiredRes = await tx.saasPaymentOrder.updateMany({
            where: { id: openOrder.id, status: openOrder.status },
            data: {
              status: "EXPIRED",
              settlementState: "NOT_RECONCILED",
              lastEventAt: dbNow,
            },
          });
          if (expiredRes.count === 1) {
            await tx.saasPaymentOrderEvent.create({
              data: {
                orderId: openOrder.id,
                accountId: params.accountId,
                provider: openOrder.provider,
                eventType: "ORDER_EXPIRED_BEFORE_RETRY",
                fromStatus: openOrder.status,
                toStatus: "EXPIRED",
                eventTimestamp: dbNow,
                actorUserId: params.actorUserId,
                reason: "Previous live order window expired before retry",
              },
            });
          }
        } else if (
          openOrder.planId === plan.id &&
          openOrder.status === "PENDING" &&
          openOrder.providerSessionId
        ) {
          reusableOrder = toOrderDto(openOrder);
          return openOrder;
        } else {
          // Cancel older unpaid live order when switching plans cleanly.
          if (openOrder.status === "CREATED" || openOrder.status === "PENDING") {
            await tx.saasPaymentOrder.updateMany({
              where: { id: openOrder.id, status: openOrder.status },
              data: { status: "CANCELLED", lastEventAt: dbNow },
            });
          } else {
            throw new SaasPaymentOrderError(
              "OPEN_LIVE_ORDER_EXISTS",
              `An active payment order (${openOrder.status}) is already being processed.`,
              409,
            );
          }
        }
      }

      const amountInr = Number(plan.priceInr);
      const amountPaise = Math.round(amountInr * 100);
      const expiresAt = new Date(dbNow.getTime() + SANDBOX_ORDER_TTL_MS);
      const idempotencyKey = `gymos_live_${params.accountId}_${randomUUID()}`;

      const order = await tx.saasPaymentOrder.create({
        data: {
          accountId: params.accountId,
          planId: plan.id,
          createdByUserId: params.actorUserId,
          provider: provider.providerName,
          isSandbox: false,
          status: "CREATED",
          expectedAmountInr: plan.priceInr,
          expectedAmountPaise: amountPaise,
          currency: "INR",
          idempotencyKey,
          settlementState: "NOT_RECONCILED",
          expiresAt,
        },
        include: {
          SaasPlan: { select: { id: true, slug: true, name: true } },
          Events: { orderBy: { createdAt: "desc" }, take: 15 },
        },
      });

      await tx.saasPaymentOrderEvent.create({
        data: {
          orderId: order.id,
          accountId: params.accountId,
          provider: provider.providerName,
          eventType: "LIVE_ORDER_CREATED",
          fromStatus: null,
          toStatus: "CREATED",
          eventTimestamp: dbNow,
          actorUserId: params.actorUserId,
          reason: `Live ${provider.providerName === "PAYLUMA" ? "Payluma" : "YouPI-PG"} payment order initialized`,
          summaryJson: { planSlug: plan.slug, amountPaise, isSandbox: false },
        },
      });

      return order;
    });
  } catch (err) {
    if (
      err instanceof SaasPaymentOrderError ||
      err instanceof SaasSubscriptionError ||
      err instanceof SaasPaymentProviderError
    ) {
      throw err;
    }
    throw err;
  }

  if (reusableOrder) {
    return reusableOrder;
  }

  try {
    const publicOrigin =
      provider.providerName === "PAYLUMA"
        ? resolvePublicSiteOrigin(params.returnUrl)
        : null;
    const providerResult =
      provider instanceof PaylumaSaasProvider
        ? await provider.createLiveOrder({
            orderId: createdOrder.id,
            accountId: createdOrder.accountId,
            planSlug: createdOrder.SaasPlan.slug,
            planName: createdOrder.SaasPlan.name,
            amountInr: Number(createdOrder.expectedAmountInr),
            amountPaise: createdOrder.expectedAmountPaise,
            currency: "INR",
            idempotencyKey: createdOrder.idempotencyKey,
            returnUrl: params.returnUrl,
            ...(publicOrigin
              ? {
                  redirectUrl: `${publicOrigin}/dashboard/billing?payluma_order=${encodeURIComponent(createdOrder.id)}`,
                  cancelUrl: `${publicOrigin}/dashboard/billing`,
                  notifyUrl: `${publicOrigin}/api/webhooks/payluma`,
                }
              : {}),
          })
        : await provider.createLiveOrder({
            orderId: createdOrder.id,
            accountId: createdOrder.accountId,
            planSlug: createdOrder.SaasPlan.slug,
            planName: createdOrder.SaasPlan.name,
            amountInr: Number(createdOrder.expectedAmountInr),
            amountPaise: createdOrder.expectedAmountPaise,
            currency: "INR",
            idempotencyKey: createdOrder.idempotencyKey,
            returnUrl: params.returnUrl,
          });

    const updated = await db.$transaction(async (tx) => {
      await acquireOrderLockInTx(tx, `saas_order_webhook:${createdOrder.id}`);
      const bound = await tx.saasPaymentOrder.updateMany({
        where: {
          id: createdOrder.id,
          status: "CREATED",
          providerSessionId: null,
        },
        data: {
          status: "PENDING",
          providerSessionId: providerResult.providerSessionId,
          providerMethod: providerResult.providerMethod,
          receivingAccountRef: providerResult.receivingAccountRef,
          checkoutUrl: providerResult.checkoutUrl,
        },
      });
      if (bound.count !== 1) {
        throw new SaasPaymentOrderError(
          "CONCURRENT_ORDER_BIND_CONFLICT",
          "Order state changed concurrently before live session could be bound",
          409,
        );
      }

      await tx.saasPaymentOrderEvent.create({
        data: {
          orderId: createdOrder.id,
          accountId: createdOrder.accountId,
          provider: provider.providerName,
          eventType: "PROVIDER_SESSION_LIVE_HTTP",
          fromStatus: "CREATED",
          toStatus: "PENDING",
          actorUserId: params.actorUserId,
          reason: `Live ${provider.providerName === "PAYLUMA" ? "Payluma" : "YouPI-PG"} payment session registered`,
          summaryJson: { providerSessionId: providerResult.providerSessionId },
        },
      });

      return tx.saasPaymentOrder.findUniqueOrThrow({
        where: { id: createdOrder.id },
        include: {
          SaasPlan: { select: { slug: true, name: true } },
          Events: { orderBy: { createdAt: "desc" }, take: 15 },
        },
      });
    });

    return toOrderDto(updated);
  } catch (err) {
    await db.$transaction(async (tx) => {
      await acquireOrderLockInTx(tx, `saas_order_webhook:${createdOrder.id}`);
      const failedRes = await tx.saasPaymentOrder.updateMany({
        where: { id: createdOrder.id, status: "CREATED" },
        data: {
          status: "FAILED",
          decisionReason:
            err instanceof Error ? err.message.slice(0, 300) : "Live provider failure",
        },
      });
      if (failedRes.count === 1) {
        await tx.saasPaymentOrderEvent.create({
          data: {
            orderId: createdOrder.id,
            accountId: createdOrder.accountId,
            provider: provider.providerName,
            eventType: "PROVIDER_SESSION_FAILED",
            fromStatus: "CREATED",
            toStatus: "FAILED",
            actorUserId: params.actorUserId,
            reason:
              err instanceof Error ? err.message.slice(0, 300) : "Live provider failure",
          },
        });
      }
    });
    if (err instanceof SaasPaymentProviderError) {
      throw new SaasPaymentOrderError(err.code, err.message, err.statusCode);
    }
    throw err;
  }
}

export async function listLiveYoupiOrdersForAccount(params: {
  accountId: string;
  prismaClient?: PrismaClient;
  provider?: YoupiPgLiveProvider | PaylumaSaasProvider;
}): Promise<SaasPaymentOrderDTO[]> {
  const db = params.prismaClient ?? defaultPrisma;
  let rows = await db.saasPaymentOrder.findMany({
    where: { accountId: params.accountId, isSandbox: false },
    include: {
      SaasPlan: { select: { slug: true, name: true } },
      Events: { orderBy: { createdAt: "desc" }, take: 10 },
    },
    orderBy: { createdAt: "desc" },
    take: 15,
  });

  const pendingSyncRows = rows
    .filter((r) => r.status === "PENDING" && Boolean(r.providerSessionId))
    .slice(0, 3);

  const paylumaEnabled = isPaylumaConfigured();
  const youpiEnabled = getYoupiPgPublicLiveStatus().liveEnabled;

  if (pendingSyncRows.length > 0 && (params.provider || paylumaEnabled || youpiEnabled)) {
    let cachedYoupi: YoupiPgLiveProvider | null = null;
    let cachedPayluma: PaylumaSaasProvider | null = null;
    let anySynced = false;

    for (const pending of pendingSyncRows) {
      if (!pending.providerSessionId) continue;
      const isPaylumaOrder =
        pending.provider === "PAYLUMA" || pending.providerSessionId.startsWith("ord_");
      const activeProvider =
        params.provider ??
        (isPaylumaOrder
          ? paylumaEnabled
            ? (cachedPayluma ??= new PaylumaSaasProvider())
            : null
          : youpiEnabled
            ? (cachedYoupi ??= new YoupiPgLiveProvider())
            : null);
      if (!activeProvider) continue;

      try {
        const remote = await activeProvider.fetchLiveOrderStatus(pending.providerSessionId);
        if (
          !remote ||
          !remote.normalizedEvent ||
          remote.orderId !== pending.id ||
          remote.paymentId !== pending.providerSessionId ||
          remote.amountPaise !== pending.expectedAmountPaise ||
          remote.currency !== pending.currency
        ) {
          continue;
        }
        const synced = await db.$transaction(async (tx) => {
          await acquireOrderLockInTx(tx, `saas_order_webhook:${pending.id}`);
          const dbNow = await readDbNow(tx);
          const fresh = await tx.saasPaymentOrder.findUnique({
            where: { id: pending.id },
            include: { SaasPlan: true },
          });
          if (!fresh || fresh.isSandbox || fresh.status !== "PENDING") {
            return false;
          }
          const applied = await applyLiveYoupiOrderEventInTx({
            tx,
            dbNow,
            order: fresh,
            provider: activeProvider.providerName,
            deliveryId: null,
            eventType: `LIVE_SYNC_${remote.rawStatus}`,
            eventTimestamp: remote.completedAt ?? dbNow,
            signatureVerified: false,
            rawEventName: remote.rawStatus,
            normalizedEvent: remote.normalizedEvent!,
            settlementClaim: remote.settlementClaim,
            method: remote.method,
            utrReference: remote.utrReference,
          });
          return applied.status !== fresh.status;
        });
        if (synced) anySynced = true;
      } catch {
        // Ignore transient provider status check failures while listing orders.
      }
    }

    if (anySynced) {
      rows = await db.saasPaymentOrder.findMany({
        where: { accountId: params.accountId, isSandbox: false },
        include: {
          SaasPlan: { select: { slug: true, name: true } },
          Events: { orderBy: { createdAt: "desc" }, take: 10 },
        },
        orderBy: { createdAt: "desc" },
        take: 15,
      });
    }
  }

  return rows.map(toOrderDto);
}

type LiveOrderWithPlan = SaasPaymentOrder & {
  SaasPlan: {
    id: string;
    slug: string;
    name: string;
    billingCycleDays: number;
    maxLocations: number | null;
    maxMembers: number | null;
  };
};

async function applyLiveYoupiOrderEventInTx(params: {
  tx: Prisma.TransactionClient;
  dbNow: Date;
  order: LiveOrderWithPlan;
  provider: SaasPaymentProviderName;
  deliveryId: string | null;
  eventType: string;
  eventTimestamp: Date;
  signatureVerified: boolean;
  rawEventName: string;
  normalizedEvent: NormalizedProviderWebhookEvent;
  settlementClaim: string;
  method: string;
  utrReference: string | null;
}): Promise<{
  accepted: true;
  duplicate: false;
  orderId: string;
  previousStatus: SaasPaymentOrderStatus;
  status: SaasPaymentOrderStatus;
  subscriptionActivated: boolean;
  subscriptionId: string | null;
}> {
  const { tx, dbNow, order } = params;
  const isSuccessSignal =
    params.normalizedEvent === "OBSERVED_SUCCESS" ||
    params.normalizedEvent === "PROVIDER_RECONCILED_CLAIM";

  let nextStatus: SaasPaymentOrderStatus = order.status;
  let nextSettlementState = order.settlementState;
  let activatedSubscriptionId = order.activatedSubscriptionId;
  let subscriptionActivated = false;

  if (isSuccessSignal) {
    if (
      order.status === "PENDING" ||
      order.status === "OBSERVED_SUCCESS" ||
      order.status === "RECONCILIATION_REQUIRED" ||
      order.status === "RECONCILED"
    ) {
      nextStatus = "VERIFIED";
      nextSettlementState =
        params.normalizedEvent === "PROVIDER_RECONCILED_CLAIM"
          ? "RECONCILED"
          : "OBSERVED_AUTO_ACTIVATED";
    } else if (order.status === "VERIFIED") {
      if (params.normalizedEvent === "PROVIDER_RECONCILED_CLAIM") {
        nextSettlementState = "RECONCILED";
      }
    }

    if (nextStatus === "VERIFIED" && !activatedSubscriptionId) {
      if (
        typeof order.SaasPlan.maxLocations === "number" &&
        typeof tx.gym?.count === "function"
      ) {
        await acquireAccountLimitLockInTx(tx, order.accountId, "locations");
        const locCount = await tx.gym.count({ where: { accountId: order.accountId } });
        if (locCount > order.SaasPlan.maxLocations) {
          throw new SaasPaymentOrderError(
            "PLAN_LIMIT_EXCEEDED",
            `Cannot activate ${order.SaasPlan.name} while account has ${locCount} locations`,
            409,
          );
        }
      }
      if (
        typeof order.SaasPlan.maxMembers === "number" &&
        typeof tx.member?.count === "function"
      ) {
        await acquireAccountLimitLockInTx(tx, order.accountId, "members");
        const memberCount = await tx.member.count({
          where: { Gym: { accountId: order.accountId }, deletedAt: null },
        });
        if (memberCount > order.SaasPlan.maxMembers) {
          throw new SaasPaymentOrderError(
            "PLAN_LIMIT_EXCEEDED",
            `Cannot activate ${order.SaasPlan.name} while account has ${memberCount} active members`,
            409,
          );
        }
      }

      const currentActive =
        typeof tx.saasSubscription.findFirst === "function"
          ? await tx.saasSubscription.findFirst({
              where: { accountId: order.accountId, status: "ACTIVE" },
              orderBy: { currentPeriodEnd: "desc" },
            })
          : null;

      const periodStart =
        currentActive?.currentPeriodEnd &&
        currentActive.currentPeriodEnd.getTime() > dbNow.getTime() &&
        order.planId === currentActive.planId
          ? currentActive.currentPeriodEnd
          : dbNow;

      const periodEnd = new Date(
        periodStart.getTime() + order.SaasPlan.billingCycleDays * 86_400_000,
      );

      if (typeof tx.saasSubscription.updateMany === "function") {
        await tx.saasSubscription.updateMany({
          where: {
            accountId: order.accountId,
            status: { in: ["TRIAL", "ACTIVE", "PENDING_VERIFICATION"] },
          },
          data: { status: "CANCELLED" },
        });
      }

      const subscription = await tx.saasSubscription.create({
        data: {
          accountId: order.accountId,
          planId: order.planId,
          status: "ACTIVE",
          currentPeriodStart: periodStart,
          currentPeriodEnd: periodEnd,
          activatedByPaymentId: null,
        },
      });
      activatedSubscriptionId = subscription.id;
      subscriptionActivated = true;

      await tx.account.update({
        where: { id: order.accountId },
        data: {
          status: "ACTIVE",
          suspendedAt: null,
          suspensionReason: null,
        },
      });

      if (order.createdByUserId && typeof tx.auditLog?.create === "function") {
        await tx.auditLog.create({
          data: {
            userId: order.createdByUserId,
            action: "saas_youpi_live_activated",
            entityType: "SaasPaymentOrder",
            entityId: order.id,
            details: {
              accountId: order.accountId,
              subscriptionId: subscription.id,
              planSlug: order.SaasPlan.slug,
              utrReference: params.utrReference,
              rawEvent: params.rawEventName,
              periodStart: periodStart.toISOString(),
              periodEnd: periodEnd.toISOString(),
            },
          },
        });
      }

      const gatewayLabel = params.provider === "PAYLUMA" ? "Payluma" : "YouPI-PG";
      await emitSaasLifecycleNotification({
        prismaClient: tx,
        accountId: order.accountId,
        type: "SUBSCRIPTION_VERIFIED",
        dedupeKey: `youpi_live_activated:${order.id}`,
        title: `Subscription active: ${order.SaasPlan.name}`,
        body: `${gatewayLabel} payment detected automatically. Your ${order.SaasPlan.name} plan is active until ${periodEnd.toISOString().slice(0, 10)}.`,
        actionUrl: "/dashboard/billing",
        metadata: {
          orderId: order.id,
          subscriptionId: subscription.id,
          planSlug: order.SaasPlan.slug,
          utrReference: params.utrReference,
        },
      });
    }
  } else if (params.normalizedEvent === "MANUAL_REVIEW") {
    if (order.status === "PENDING") {
      nextStatus = "RECONCILIATION_REQUIRED";
      nextSettlementState = "MANUAL_REVIEW";
    } else if (order.status === "VERIFIED" && params.provider === "PAYLUMA") {
      nextStatus = "RECONCILIATION_REQUIRED";
      nextSettlementState = "PAYLUMA_REVERTED";
    }
  } else if (
    params.normalizedEvent === "FAILED" ||
    params.normalizedEvent === "EXPIRED" ||
    params.normalizedEvent === "CANCELLED"
  ) {
    if (order.status === "PENDING") {
      nextStatus = params.normalizedEvent;
      nextSettlementState = "NOT_RECONCILED";
    }
  }

  const updatedRes = await tx.saasPaymentOrder.updateMany({
    where: {
      id: order.id,
      status: order.status,
      providerSessionId: order.providerSessionId,
    },
    data: {
      status: nextStatus,
      settlementState: nextSettlementState,
      providerMethod: order.providerMethod ?? params.method,
      utrReference: order.utrReference ?? params.utrReference,
      verifiedAt: nextStatus === "VERIFIED" ? order.verifiedAt ?? dbNow : order.verifiedAt,
      decisionReason:
        nextStatus === "VERIFIED"
          ? `Instant ${params.provider === "PAYLUMA" ? "Payluma" : "YouPI-PG"} ${params.rawEventName} auto-verification`
          : order.decisionReason,
      activatedSubscriptionId,
      lastEventAt: dbNow,
    },
  });
  if (updatedRes.count !== 1) {
    throw new SaasPaymentProviderError(
      "CONCURRENT_ORDER_MODIFICATION",
      "Payment order changed concurrently during webhook processing",
      409,
    );
  }

  await tx.saasPaymentOrderEvent.create({
    data: {
      orderId: order.id,
      accountId: order.accountId,
      provider: params.provider,
      ...(params.deliveryId ? { deliveryId: params.deliveryId } : {}),
      eventType: params.eventType,
      fromStatus: order.status,
      toStatus: nextStatus,
      eventTimestamp: params.eventTimestamp,
      signatureVerified: params.signatureVerified,
      reason: subscriptionActivated
        ? `Live ${params.provider === "PAYLUMA" ? "Payluma" : "YouPI-PG"} payment (${params.rawEventName}) auto-activated subscription.`
        : `Processed live ${params.provider === "PAYLUMA" ? "Payluma" : "YouPI-PG"} ${params.rawEventName}`,
      summaryJson: {
        rawEvent: params.rawEventName,
        settlementState: nextSettlementState,
        utrReference: params.utrReference,
        subscriptionActivated,
        activatedSubscriptionId,
      },
    },
  });

  return {
    accepted: true as const,
    duplicate: false as const,
    orderId: order.id,
    previousStatus: order.status,
    status: nextStatus,
    subscriptionActivated,
    subscriptionId: activatedSubscriptionId,
  };
}

async function finalizeVerifiedLiveWebhookTx(params: {
  db: PrismaClient;
  verified: Awaited<ReturnType<YoupiPgLiveProvider["verifyAndParseWebhook"]>>;
}) {
  const { db, verified } = params;
  return db.$transaction(async (tx) => {
    await acquireOrderLockInTx(tx, `saas_order_webhook:${verified.orderId}`);
    const dbNow = await readDbNow(tx);

    const existingDelivery = await tx.saasPaymentOrderEvent.findUnique({
      where: { deliveryId: verified.deliveryId },
    });
    if (existingDelivery) {
      const current = await tx.saasPaymentOrder.findUniqueOrThrow({
        where: { id: existingDelivery.orderId },
      });
      return {
        accepted: true as const,
        duplicate: true,
        orderId: current.id,
        previousStatus: current.status,
        status: current.status,
        subscriptionActivated: false,
        subscriptionId: current.activatedSubscriptionId,
      };
    }

    const order = await tx.saasPaymentOrder.findUnique({
      where: { id: verified.orderId },
      include: { SaasPlan: true },
    });
    if (!order) {
      throw new SaasPaymentProviderError(
        "UNKNOWN_ORDER",
        `Unknown GymOS payment order '${verified.orderId}'`,
        404,
      );
    }

    if (order.isSandbox) {
      throw new SaasPaymentProviderError(
        "SANDBOX_MODE_MISMATCH",
        "Live payment webhook cannot mutate a sandbox order",
        409,
      );
    }

    if (order.status === "CREATED" || !order.providerSessionId) {
      throw new SaasPaymentProviderError(
        "PROVIDER_SESSION_NOT_BOUND",
        "Payment order session is not yet bound; retry webhook after session registration completes",
        409,
      );
    }

    if (order.providerSessionId !== verified.providerSessionId) {
      throw new SaasPaymentProviderError(
        "PROVIDER_SESSION_MISMATCH",
        "Webhook paymentId does not match order providerSessionId",
        409,
      );
    }

    if (
      order.expectedAmountPaise !== verified.amountPaise ||
      order.currency !== verified.currency
    ) {
      throw new SaasPaymentProviderError(
        "AMOUNT_MISMATCH",
        "Webhook amount or currency does not match expected order",
        409,
      );
    }

    return applyLiveYoupiOrderEventInTx({
      tx,
      dbNow,
      order,
      provider: verified.provider,
      deliveryId: verified.deliveryId,
      eventType: `LIVE_WEBHOOK_${verified.rawEventName}`,
      eventTimestamp: verified.eventTimestamp,
      signatureVerified: true,
      rawEventName: verified.rawEventName,
      normalizedEvent: verified.normalizedEvent,
      settlementClaim: verified.settlementClaim,
      method: verified.method,
      utrReference: verified.utrReference,
    });
  });
}

/**
 * Processes cryptographically verified live YouPI-PG webhook notifications.
 * Instantly activates the workspace subscription when OBSERVED_SUCCESS or RECONCILED arrives.
 */
export async function processYoupiPgLiveWebhook(params: {
  rawBody: string;
  headers: Record<string, string | undefined>;
  prismaClient?: PrismaClient;
  provider?: YoupiPgLiveProvider;
  nowMs?: number;
}): Promise<{
  accepted: true;
  duplicate: boolean;
  orderId: string;
  previousStatus: SaasPaymentOrderStatus;
  status: SaasPaymentOrderStatus;
  subscriptionActivated: boolean;
  subscriptionId: string | null;
}> {
  const db = params.prismaClient ?? defaultPrisma;
  const provider = params.provider ?? new YoupiPgLiveProvider();

  const verified = await provider.verifyAndParseWebhook({
    rawBody: params.rawBody,
    headers: params.headers,
    nowMs: params.nowMs,
  });

  return finalizeVerifiedLiveWebhookTx({ db, verified });
}

/**
 * Processes cryptographically verified Payluma webhook notifications for SaaS orders.
 */
export async function processPaylumaLiveWebhook(params: {
  rawBody: string;
  headers: Record<string, string | undefined>;
  prismaClient?: PrismaClient;
  provider?: PaylumaSaasProvider;
  nowMs?: number;
}): Promise<{
  accepted: true;
  duplicate: boolean;
  orderId: string;
  previousStatus: SaasPaymentOrderStatus;
  status: SaasPaymentOrderStatus;
  subscriptionActivated: boolean;
  subscriptionId: string | null;
}> {
  const db = params.prismaClient ?? defaultPrisma;
  const provider = params.provider ?? new PaylumaSaasProvider();

  const verified = await provider.verifyAndParseWebhook({
    rawBody: params.rawBody,
    headers: params.headers,
    nowMs: params.nowMs,
  });

  return finalizeVerifiedLiveWebhookTx({ db, verified });
}
