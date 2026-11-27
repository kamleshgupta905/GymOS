"use client";

import * as React from "react";
import { FlaskConical, RefreshCw, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type SandboxOrderEvent = {
  id: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
  createdAt: string;
};

type SandboxOrderItem = {
  id: string;
  planName: string;
  planSlug: string;
  provider: string;
  isSandbox: boolean;
  status: string;
  settlementState: string;
  expectedAmountInr: number;
  currency: string;
  receivingAccountRef: string | null;
  providerSessionId: string | null;
  utrReference: string | null;
  expiresAt: string | null;
  decisionReason: string | null;
  createdAt: string;
  events: SandboxOrderEvent[];
};

type ProviderStatus = {
  provider: string;
  sandboxEnabled: boolean;
  mode: string;
  receivingAccountRef: string | null;
  reason?: string;
};

function statusLabel(status: string): string {
  switch (status) {
    case "CREATED":
    case "PENDING":
      return "Awaiting sandbox checkout / observation";
    case "OBSERVED_SUCCESS":
      return "Observed (NOT settled — awaiting independent reconciliation)";
    case "RECONCILIATION_REQUIRED":
      return "Reconciliation required by Platform Super Admin";
    case "RECONCILED":
      return "Reconciled (awaiting final sandbox verification)";
    case "VERIFIED":
      return "Sandbox verified (test mode — no live activation)";
    case "FAILED":
      return "Failed (safe to retry)";
    case "EXPIRED":
      return "Expired (safe to retry)";
    case "CANCELLED":
      return "Cancelled (safe to retry)";
    case "REJECTED":
      return "Rejected";
    default:
      return status;
  }
}

export function YoupiSandboxOrderCard({
  selectedPlanSlug,
  canManageBilling,
}: {
  selectedPlanSlug: string;
  canManageBilling: boolean;
}) {
  const [providerStatus, setProviderStatus] = React.useState<ProviderStatus | null>(null);
  const [orders, setOrders] = React.useState<SandboxOrderItem[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadSandboxOrders = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/saas/sandbox-orders", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setProviderStatus(data.providerStatus ?? null);
      setOrders(Array.isArray(data.orders) ? data.orders : []);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadSandboxOrders();
  }, [loadSandboxOrders]);

  async function handleCreateSandboxOrder() {
    if (!selectedPlanSlug) {
      setFeedback({ type: "err", text: "Select a commercial plan above first." });
      return;
    }
    setCreating(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/saas/sandbox-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId: selectedPlanSlug }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "err", text: data.error || "Could not create sandbox order" });
        return;
      }
      setFeedback({
        type: "ok",
        text: "Sandbox test order created. No real money is collected and subscriptions never auto-activate.",
      });
      await loadSandboxOrders();
    } finally {
      setCreating(false);
    }
  }

  if (providerStatus && !providerStatus.sandboxEnabled && orders.length === 0) {
    return null;
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <FlaskConical className="h-4 w-4 text-amber-500" />
            YouPI-PG Experimental Sandbox Order
          </CardTitle>
          <Badge variant="outline">SANDBOX ONLY • NO AUTO-ACTIVATION</Badge>
        </div>
        <CardDescription>
          Test-only order tracking for YouPI-PG integration. Observed notifications never mark an order paid or activate a live subscription.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {providerStatus && !providerStatus.sandboxEnabled && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs space-y-1">
            <p className="font-semibold flex items-center gap-1.5">
              <ShieldAlert className="h-3.5 w-3.5" />
              YouPI-PG Sandbox Disabled
            </p>
            <p className="text-muted-foreground">
              {providerStatus.reason || "Sandbox mode is disabled in this environment."} Use the manual UPI/UTR workflow above until sandbox testing is explicitly enabled.
            </p>
          </div>
        )}

        {feedback && (
          <div
            role={feedback.type === "err" ? "alert" : "status"}
            className={`rounded-lg border p-3 text-xs ${
              feedback.type === "err"
                ? "border-destructive/50 bg-destructive/10 text-destructive"
                : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {canManageBilling && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={creating || !providerStatus?.sandboxEnabled || !selectedPlanSlug}
              onClick={() => void handleCreateSandboxOrder()}
            >
              {creating ? "Creating Sandbox Order..." : `Create Sandbox Order (${selectedPlanSlug || "Select Plan"})`}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={loading}
            onClick={() => void loadSandboxOrders()}
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? "animate-spin" : ""}`} />
            Refresh Sandbox Orders
          </Button>
        </div>

        {orders.length > 0 && (
          <div className="space-y-2 border-t pt-3">
            {orders.map((order) => (
              <div key={order.id} className="rounded-lg border p-3 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {order.planName || order.planSlug} • ₹{order.expectedAmountInr.toLocaleString("en-IN")} {order.currency}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline">SANDBOX</Badge>
                    <Badge variant={order.status === "REJECTED" || order.status === "FAILED" ? "destructive" : "secondary"}>
                      {order.status}
                    </Badge>
                  </div>
                </div>
                <p className="text-muted-foreground">{statusLabel(order.status)}</p>
                <p className="font-mono text-[11px] text-muted-foreground">
                  Order: {order.id} | Settlement: {order.settlementState}
                  {order.providerSessionId ? ` | Ref: ${order.providerSessionId}` : ""}
                </p>
                {order.decisionReason && (
                  <p className="text-destructive">Decision note: {order.decisionReason}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
