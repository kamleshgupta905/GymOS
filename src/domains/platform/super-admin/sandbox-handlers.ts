import { NextRequest, NextResponse } from "next/server";
import type { SaasPaymentOrderStatus } from "@prisma/client";
import { z } from "zod";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { requireSuperAdminApi } from "@/lib/saas/super-admin-auth";
import {
  decideSandboxOrderBySuperAdmin,
  listSandboxOrdersForPlatform,
  reconcileSandboxOrderBySuperAdmin,
  SaasPaymentOrderError,
} from "@/lib/saas/payment-orders";
import { parsePagination } from "./service";

const VALID_ORDER_STATUSES = new Set<SaasPaymentOrderStatus>([
  "CREATED",
  "PENDING",
  "OBSERVED_SUCCESS",
  "RECONCILIATION_REQUIRED",
  "RECONCILED",
  "VERIFIED",
  "FAILED",
  "EXPIRED",
  "CANCELLED",
  "REJECTED",
]);

const sandboxOrderActionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("RECONCILE"),
      utrReference: z.string().trim().min(10).max(32),
      reason: z.string().trim().min(5).max(500),
    })
    .strict(),
  z
    .object({
      action: z.literal("VERIFY_SANDBOX"),
      reason: z.string().trim().min(5).max(500),
    })
    .strict(),
  z
    .object({
      action: z.literal("REJECT"),
      reason: z.string().trim().min(5).max(500),
    })
    .strict(),
]);

export async function platformSandboxOrdersGetHandler(request: NextRequest) {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;

  const { page, limit, skip, q } = parsePagination(request.nextUrl.searchParams);
  const rawStatus = request.nextUrl.searchParams.get("status") ?? "";
  const status = VALID_ORDER_STATUSES.has(rawStatus as SaasPaymentOrderStatus)
    ? (rawStatus as SaasPaymentOrderStatus)
    : undefined;

  const result = await listSandboxOrdersForPlatform({
    page,
    limit,
    skip,
    status,
    q,
  });
  return NextResponse.json({ success: true, ...result });
}

export async function platformSandboxOrderReconcilePostHandler(
  request: NextRequest,
  orderId: string,
) {
  const actor = await requireSuperAdminApi();
  if (actor instanceof NextResponse) return actor;

  const parsed = await parseJsonBody(request, sandboxOrderActionSchema);
  if (!parsed.ok) return parsed.response;

  try {
    if (parsed.data.action === "RECONCILE") {
      const order = await reconcileSandboxOrderBySuperAdmin({
        orderId,
        actorUserId: actor.userId,
        utrReference: parsed.data.utrReference,
        reason: parsed.data.reason,
      });
      return NextResponse.json({
        success: true,
        order,
        subscriptionActivated: false,
      });
    }

    const res = await decideSandboxOrderBySuperAdmin({
      orderId,
      actorUserId: actor.userId,
      decision: parsed.data.action,
      reason: parsed.data.reason,
    });
    return NextResponse.json({ success: true, ...res });
  } catch (err) {
    if (err instanceof SaasPaymentOrderError) {
      return NextResponse.json(
        { success: false, error: err.message, code: err.code },
        { status: err.statusCode },
      );
    }
    throw err;
  }
}
