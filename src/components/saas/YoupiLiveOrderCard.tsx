"use client";

import * as React from "react";
import { usePaymentAvailability } from "./payment-availability";
import { CheckCircle2, ExternalLink, Loader2, RefreshCw, Zap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type YoupiLiveOrderItem = {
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
  checkoutUrl: string | null;
  expiresAt: string | null;
  decisionReason: string | null;
  createdAt: string;
};

type YoupiLiveStatus = {
  provider: string;
  liveEnabled: boolean;
  mode: string;
  receivingAccountRef: string | null;
  reason?: string;
};

function liveStatusLabel(status: string, gatewayLabel: string): string {
  switch (status) {
    case "CREATED":
    case "PENDING":
      return `Waiting for UPI payment — detects automatically via ${gatewayLabel} webhook`;
    case "VERIFIED":
      return "Payment confirmed automatically — plan activated";
    case "FAILED":
      return "Payment failed — you can retry immediately";
    case "EXPIRED":
      return "Checkout window expired — start a new order";
    case "CANCELLED":
      return "Cancelled — ready to retry";
    default:
      return status;
  }
}

export function YoupiLiveOrderCard({
  selectedPlanSlug,
  canManageBilling,
  disabledPlanReason,
  onOrderVerified,
}: {
  selectedPlanSlug: string;
  canManageBilling: boolean;
  disabledPlanReason?: string | null;
  onOrderVerified?: () => void;
}) {
  const [providerStatus, setProviderStatus] = React.useState<YoupiLiveStatus | null>(null);
  const availability = usePaymentAvailability();
  const upiAvailable = availability.data?.available === true && !availability.error;
  const [orders, setOrders] = React.useState<YoupiLiveOrderItem[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{ type: "ok" | "err"; text: string } | null>(null);
  const verifiedNotifiedRef = React.useRef<Set<string>>(new Set());

  const loadOrders = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/saas/youpi-orders", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setProviderStatus(data.providerStatus ?? null);
      const nextOrders: YoupiLiveOrderItem[] = Array.isArray(data.orders) ? data.orders : [];
      setOrders(nextOrders);

      const newlyVerified = nextOrders.find(
        (o) => o.status === "VERIFIED" && !verifiedNotifiedRef.current.has(o.id),
      );
      if (newlyVerified) {
        verifiedNotifiedRef.current.add(newlyVerified.id);
        onOrderVerified?.();
      }
    } catch {
      setFeedback({ type: "err", text: "Could not refresh payment status. Please retry." });
    } finally {
      setLoading(false);
    }
  }, [onOrderVerified]);

  React.useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const hasPendingOrder = orders.some(
    (o) => o.status === "CREATED" || o.status === "PENDING",
  );

  // Instant live status polling while awaiting YouPI-PG webhook
  React.useEffect(() => {
    if (!hasPendingOrder) return;
    const timer = setInterval(() => {
      void loadOrders();
    }, 3000);
    return () => clearInterval(timer);
  }, [hasPendingOrder, loadOrders]);

  async function handleStartInstantCheckout() {
    if (!selectedPlanSlug) {
      setFeedback({ type: "err", text: "Select a plan above first." });
      return;
    }
    if (disabledPlanReason) {
      setFeedback({ type: "err", text: disabledPlanReason });
      return;
    }
    setCreating(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/saas/youpi-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId: selectedPlanSlug }),
      });
      const data = await res.json().catch(() => ({}));
      const activeGatewayLabel =
        data?.order?.provider === "PAYLUMA" ||
        providerStatus?.provider === "PAYLUMA" ||
        availability.data?.provider === "PAYLUMA"
          ? "Payluma"
          : "YouPI-PG";
      if (!res.ok) {
        if (data.code === "PAYMENT_VERIFICATION_OFFLINE") void availability.mutate();
        setFeedback({
          type: "err",
          text: data.error || `Could not start ${activeGatewayLabel} checkout`,
        });
        return;
      }
      if (data.order?.checkoutUrl && typeof window !== "undefined") {
        const popup = window.open(String(data.order.checkoutUrl), "_blank", "noopener,noreferrer");
        setFeedback({
          type: "ok",
          text: popup
            ? `${activeGatewayLabel} checkout ready. Complete payment with your UPI PIN — subscription activates automatically without UTR or screenshot.`
            : `${activeGatewayLabel} checkout created (browser blocked popup). Click 'Open ${activeGatewayLabel} Checkout' below to pay.`,
        });
      } else {
        setFeedback({
          type: "ok",
          text: `${activeGatewayLabel} checkout ready. Complete payment with your UPI PIN — subscription activates automatically without UTR or screenshot.`,
        });
      }
      await loadOrders();
    } catch {
      setFeedback({ type: "err", text: "Could not connect to the payment service. Please retry or contact GymOS support." });
    } finally {
      setCreating(false);
    }
  }

  const isPayluma =
    providerStatus?.provider === "PAYLUMA" ||
    availability.data?.provider === "PAYLUMA";
  const gatewayLabel = isPayluma ? "Payluma" : "YouPI-PG";

  return (
    <Card className="border-emerald-500/30">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Zap className="h-4 w-4 text-emerald-500" />
            {gatewayLabel} Instant UPI Auto-Tracking
          </CardTitle>
          <Badge variant={upiAvailable ? "default" : "secondary"}>
            {upiAvailable ? "UPI AVAILABLE" : "UPI PAUSED"}
          </Badge>
        </div>
        <CardDescription>
          Pay via {gatewayLabel} dynamic UPI checkout. Payment status is tracked automatically via webhook — no manual UTR or screenshot upload required.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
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

        {!upiAvailable && availability.data?.message && (
          <p className="rounded-lg border border-amber-300/70 bg-amber-50/70 px-3 py-2 text-xs text-amber-950">
            {availability.data.message}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {canManageBilling && (
            <Button
              type="button"
              size="sm"
              className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold"
              disabled={
                creating ||
                !upiAvailable ||
                !providerStatus?.liveEnabled ||
                !selectedPlanSlug ||
                Boolean(disabledPlanReason)
              }
              onClick={() => void handleStartInstantCheckout()}
            >
              {creating ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                  Starting {gatewayLabel} Checkout...
                </>
              ) : (
                `Pay Instantly via ${gatewayLabel} (${selectedPlanSlug || "Select Plan"})`
              )}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={loading}
            onClick={() => void loadOrders()}
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? "animate-spin" : ""}`} />
            Check Status
          </Button>
        </div>

        {orders.length > 0 && (
          <div className="space-y-2 border-t pt-3">
            {orders.map((order) => (
              <div key={order.id} className="rounded-lg border p-3 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {order.planName || order.planSlug} • ₹{order.expectedAmountInr.toLocaleString("en-IN")} {order.currency}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {order.status === "VERIFIED" ? (
                      <Badge className="bg-emerald-500 text-slate-950">
                        <CheckCircle2 className="h-3 w-3 mr-1" />
                        VERIFIED
                      </Badge>
                    ) : (
                      <Badge variant={order.status === "FAILED" || order.status === "REJECTED" ? "destructive" : "secondary"}>
                        {order.status}
                      </Badge>
                    )}
                  </div>
                </div>
                <p className="text-muted-foreground">
                  {liveStatusLabel(order.status, order.provider === "PAYLUMA" ? "Payluma" : "YouPI-PG")}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-mono text-[11px] text-muted-foreground">
                    Order: {order.id}
                    {order.utrReference ? ` | UTR: ${order.utrReference}` : ""}
                  </p>
                  {order.checkoutUrl && order.status === "PENDING" && (
                    <Button asChild size="sm" variant="outline">
                      <a href={order.checkoutUrl} target="_blank" rel="noopener noreferrer">
                        Open {order.provider === "PAYLUMA" ? "Payluma" : "YouPI-PG"} Checkout
                        <ExternalLink className="h-3.5 w-3.5 ml-1" />
                      </a>
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
