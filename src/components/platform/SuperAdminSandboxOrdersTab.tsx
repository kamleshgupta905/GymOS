"use client";

import * as React from "react";
import { CheckCircle2, ChevronDown, ShieldAlert, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  formatRelativeTime,
  getStatusDotClasses,
  getStatusPillClasses,
} from "./super-admin-types";

type SandboxOrderEventRow = {
  id: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string | null;
  deliveryId: string | null;
  signatureVerified: boolean;
  reason: string | null;
  createdAt: string;
};

type PlatformSandboxOrderRow = {
  id: string;
  planName: string;
  planSlug: string;
  provider: string;
  isSandbox: boolean;
  status: string;
  settlementState: string;
  expectedAmountInr: number;
  currency: string;
  providerSessionId: string | null;
  utrReference: string | null;
  reconciledAt: string | null;
  reconciliationNotes: string | null;
  verifiedAt: string | null;
  decisionReason: string | null;
  createdAt: string;
  account?: { id: string; name: string; status: string };
  events: SandboxOrderEventRow[];
};

export function SuperAdminSandboxOrdersTab({
  rows,
  onCompleted,
  onFeedback,
}: {
  rows: Array<Record<string, unknown>>;
  onCompleted: () => Promise<void>;
  onFeedback: (fb: { type: "ok" | "err"; text: string }) => void;
}) {
  const [utrMap, setUtrMap] = React.useState<Record<string, string>>({});
  const [reasonMap, setReasonMap] = React.useState<Record<string, string>>({});
  const [busyOrderId, setBusyOrderId] = React.useState<string | null>(null);

  const orders = rows as unknown as PlatformSandboxOrderRow[];

  async function runAction(
    orderId: string,
    action: "RECONCILE" | "VERIFY_SANDBOX" | "REJECT",
  ) {
    const reason = (reasonMap[orderId] ?? "").trim();
    const utrReference = (utrMap[orderId] ?? "").trim();
    if (reason.length < 5) {
      onFeedback({
        type: "err",
        text: "Enter an audit reason (at least 5 characters) before taking action.",
      });
      return;
    }
    if (action === "RECONCILE" && utrReference.length < 10) {
      onFeedback({
        type: "err",
        text: "Enter a 10–32 character bank UTR reference to record independent reconciliation.",
      });
      return;
    }

    setBusyOrderId(orderId);
    try {
      const res = await fetch(
        `/api/platform/sandbox-orders/${encodeURIComponent(orderId)}/reconcile`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            action === "RECONCILE"
              ? { action, utrReference, reason }
              : { action, reason },
          ),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onFeedback({ type: "err", text: data.error || "Sandbox order action failed" });
        return;
      }
      onFeedback({
        type: "ok",
        text: `Order ${orderId} updated to ${data.order?.status ?? action} (sandbox only; live subscription unchanged).`,
      });
      await onCompleted();
    } finally {
      setBusyOrderId(null);
    }
  }

  if (orders.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No YouPI-PG sandbox payment orders recorded yet.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs flex items-center gap-2">
        <ShieldAlert className="h-4 w-4 text-amber-500 shrink-0" />
        <span>
          Sandbox reconciliation console: webhooks never settle payments automatically, and sandbox verification never activates live commercial subscriptions.
        </span>
      </div>

      {orders.map((order) => {
        const canReconcile =
          order.status === "OBSERVED_SUCCESS" ||
          order.status === "RECONCILIATION_REQUIRED";
        const canVerifySandbox = order.status === "RECONCILED";
        const canReject =
          order.status === "PENDING" ||
          order.status === "OBSERVED_SUCCESS" ||
          order.status === "RECONCILIATION_REQUIRED" ||
          order.status === "RECONCILED";

        return (
          <Card key={order.id} className="gap-3 py-4 transition-all hover:border-primary/35">
            <CardContent className="px-5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <span>{order.account?.name ?? order.account?.id ?? "Workspace"}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {order.isSandbox ? `${order.provider} SANDBOX` : `${order.provider} LIVE`}
                  </Badge>
                  <Badge
                    variant="outline"
                    className={`gap-1.5 text-[10px] ${getStatusPillClasses(order.status)}`}
                  >
                    <span className={`size-1.5 rounded-full ${getStatusDotClasses(order.status)}`} />
                    {order.status}
                  </Badge>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold tabular-nums">
                    ₹{order.expectedAmountInr.toLocaleString("en-IN")}
                  </span>
                  <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                    {order.planName || order.planSlug}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                <span>{formatRelativeTime(order.createdAt)}</span>
                <span>Settlement: <strong className="text-foreground">{order.settlementState}</strong></span>
                {order.utrReference && (
                  <span className="font-mono">UTR: {order.utrReference}</span>
                )}
                {order.decisionReason && (
                  <span className="text-foreground">{order.decisionReason}</span>
                )}
              </div>

              {(canReconcile || canVerifySandbox || canReject) && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {canReconcile && (
                    <Input
                      value={utrMap[order.id] ?? order.utrReference ?? ""}
                      onChange={(e) =>
                        setUtrMap((prev) => ({ ...prev, [order.id]: e.target.value }))
                      }
                      placeholder="Bank UTR (10-32 chars)"
                      className="w-44 h-8 text-xs"
                    />
                  )}
                  <Input
                    value={reasonMap[order.id] ?? ""}
                    onChange={(e) =>
                      setReasonMap((prev) => ({ ...prev, [order.id]: e.target.value }))
                    }
                    placeholder="Audit / bank-check reason"
                    className="w-60 h-8 text-xs"
                  />
                  {canReconcile && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyOrderId === order.id}
                      onClick={() => void runAction(order.id, "RECONCILE")}
                    >
                      Mark Reconciled
                    </Button>
                  )}
                  {canVerifySandbox && (
                    <Button
                      size="sm"
                      disabled={busyOrderId === order.id}
                      onClick={() => void runAction(order.id, "VERIFY_SANDBOX")}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                      Verify Sandbox
                    </Button>
                  )}
                  {canReject && (
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busyOrderId === order.id}
                      onClick={() => void runAction(order.id, "REJECT")}
                    >
                      <XCircle className="h-3.5 w-3.5 mr-1" />
                      Reject
                    </Button>
                  )}
                </div>
              )}

              {order.events?.length > 0 && (
                <details className="group border-t pt-2">
                  <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                    <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
                    {order.events.length} gateway event{order.events.length === 1 ? "" : "s"}
                  </summary>
                  <div className="mt-2 space-y-1 font-mono text-[11px] text-muted-foreground">
                    {order.events.slice(0, 5).map((ev) => (
                      <div key={ev.id}>
                        {formatRelativeTime(ev.createdAt)} · {ev.eventType} ({ev.fromStatus ?? "INIT"} → {ev.toStatus ?? "-"})
                        {ev.signatureVerified ? " [HMAC OK]" : ""}
                        {ev.reason ? ` — ${ev.reason}` : ""}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
