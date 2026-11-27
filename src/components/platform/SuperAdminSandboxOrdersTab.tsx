"use client";

import * as React from "react";
import { CheckCircle2, ShieldAlert, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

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
          <Card key={order.id}>
            <CardContent className="p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <span>{order.account?.name ?? order.account?.id ?? "Workspace"}</span>
                  <Badge variant="outline">{order.provider} SANDBOX</Badge>
                  <Badge variant={order.status === "REJECTED" ? "destructive" : "secondary"}>
                    {order.status}
                  </Badge>
                  <span>₹{order.expectedAmountInr} {order.currency}</span>
                  <span className="text-muted-foreground">({order.planName || order.planSlug})</span>
                </div>
                <span className="font-mono text-[11px] text-muted-foreground">
                  Settlement: {order.settlementState}
                </span>
              </div>

              <div className="font-mono text-[11px] text-muted-foreground space-y-0.5">
                <p>
                  Order ID: {order.id} | Provider Ref: {order.providerSessionId ?? "none"} | UTR: {order.utrReference ?? "none"}
                </p>
                {order.reconciliationNotes && (
                  <p>Reconciled ({order.reconciledAt?.slice(0, 19)}): {order.reconciliationNotes}</p>
                )}
                {order.decisionReason && (
                  <p>Decision ({order.verifiedAt?.slice(0, 19)}): {order.decisionReason}</p>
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
                    placeholder="Required audit / bank-check reason"
                    className="w-64 h-8 text-xs"
                  />
                  {canReconcile && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyOrderId === order.id}
                      onClick={() => void runAction(order.id, "RECONCILE")}
                    >
                      Mark Independently Reconciled
                    </Button>
                  )}
                  {canVerifySandbox && (
                    <Button
                      size="sm"
                      disabled={busyOrderId === order.id}
                      onClick={() => void runAction(order.id, "VERIFY_SANDBOX")}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                      Verify Sandbox Order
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
                <div className="border-t pt-2 space-y-1 font-mono text-[11px] text-muted-foreground">
                  {order.events.slice(0, 4).map((ev) => (
                    <div key={ev.id}>
                      {ev.createdAt.slice(0, 19)} • {ev.eventType} ({ev.fromStatus ?? "INIT"} → {ev.toStatus ?? "-"})
                      {ev.signatureVerified ? " [HMAC OK]" : ""}
                      {ev.reason ? ` — ${ev.reason}` : ""}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
