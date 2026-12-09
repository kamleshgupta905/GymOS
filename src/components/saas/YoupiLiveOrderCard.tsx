"use client";

import * as React from "react";
import { usePaymentAvailability } from "./payment-availability";
import { CheckCircle2, ChevronDown, ChevronUp, ExternalLink, Loader2, RefreshCw, Zap } from "lucide-react";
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

function liveStatusLabel(status: string): string {
  switch (status) {
    case "CREATED":
    case "PENDING":
      return "Waiting for UPI payment — activates automatically once paid";
    case "VERIFIED":
      return "Payment confirmed — subscription active";
    case "FAILED":
      return "Payment failed — you can retry anytime";
    case "EXPIRED":
      return "Checkout window expired";
    case "CANCELLED":
      return "Cancelled";
    default:
      return status;
  }
}

function statusBadgeLabel(status: string): string {
  switch (status) {
    case "CREATED":
    case "PENDING":
      return "Pending";
    case "VERIFIED":
      return "Paid";
    case "FAILED":
      return "Failed";
    case "EXPIRED":
      return "Expired";
    case "CANCELLED":
      return "Cancelled";
    default:
      return status;
  }
}

export function YoupiLiveOrderCard({
  selectedPlanSlug,
  selectedPlanName,
  selectedPlanPriceInr,
  canManageBilling,
  disabledPlanReason,
  onOrderVerified,
}: {
  selectedPlanSlug: string;
  selectedPlanName?: string;
  selectedPlanPriceInr?: number;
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
  const [showPastAttempts, setShowPastAttempts] = React.useState(false);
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

  // Automatic polling while awaiting UPI completion
  React.useEffect(() => {
    if (!hasPendingOrder) return;
    const timer = setInterval(() => {
      void loadOrders();
    }, 3000);
    return () => clearInterval(timer);
  }, [hasPendingOrder, loadOrders]);

  const isPayluma =
    providerStatus?.provider === "PAYLUMA" ||
    availability.data?.provider === "PAYLUMA";
  const gatewayLabel = isPayluma ? "Payluma" : "Instant";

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
        data?.order?.provider === "PAYLUMA" || isPayluma ? "Payluma" : "UPI";
      if (!res.ok) {
        if (data.code === "PAYMENT_VERIFICATION_OFFLINE") void availability.mutate();
        setFeedback({
          type: "err",
          text: data.error || `Could not start ${activeGatewayLabel} checkout.`,
        });
        return;
      }
      if (data.order?.checkoutUrl && typeof window !== "undefined") {
        const popup = window.open(String(data.order.checkoutUrl), "_blank", "noopener,noreferrer");
        setFeedback({
          type: "ok",
          text: popup
            ? "UPI payment page opened in a new tab. Your subscription activates automatically right after payment."
            : "Checkout ready below. Click 'Open UPI Payment Page' to complete your payment.",
        });
      } else {
        setFeedback({
          type: "ok",
          text: "Checkout ready. Complete payment with your UPI app — your subscription activates automatically.",
        });
      }
      await loadOrders();
    } catch {
      setFeedback({ type: "err", text: "Could not connect to the payment service. Please retry or contact support." });
    } finally {
      setCreating(false);
    }
  }

  const activeOrVerifiedOrders = React.useMemo(
    () =>
      orders.filter(
        (o) =>
          o.status === "PENDING" ||
          o.status === "CREATED" ||
          o.status === "OBSERVED_SUCCESS" ||
          o.status === "VERIFIED",
      ),
    [orders],
  );
  const pastAttemptOrders = React.useMemo(
    () =>
      orders.filter(
        (o) =>
          o.status !== "PENDING" &&
          o.status !== "CREATED" &&
          o.status !== "OBSERVED_SUCCESS" &&
          o.status !== "VERIFIED",
      ),
    [orders],
  );
  const displayedOrders = showPastAttempts ? orders : activeOrVerifiedOrders;

  const ctaPlanSummary = selectedPlanName
    ? selectedPlanPriceInr
      ? `Pay ₹${selectedPlanPriceInr.toLocaleString("en-IN")} (${selectedPlanName})`
      : `Pay for ${selectedPlanName}`
    : "Select a Plan Above";

  return (
    <Card className="border-emerald-500/25">
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Zap className="h-4 w-4 text-emerald-500" />
            Instant UPI Checkout
          </CardTitle>
          <Badge variant={upiAvailable ? "default" : "secondary"}>
            {upiAvailable ? `${gatewayLabel} UPI Ready` : "UPI Paused"}
          </Badge>
        </div>
        <CardDescription>
          Pay using GPay, PhonePe, Paytm, or BHIM. Your plan activates automatically right after payment.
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

        <div className="flex flex-wrap items-center gap-2.5">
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
                  Opening Checkout...
                </>
              ) : (
                ctaPlanSummary
              )}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void loadOrders()}
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh Status
          </Button>
          {pastAttemptOrders.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-xs text-muted-foreground"
              onClick={() => setShowPastAttempts((prev) => !prev)}
            >
              {showPastAttempts ? (
                <>
                  Hide past attempts ({pastAttemptOrders.length})
                  <ChevronUp className="h-3.5 w-3.5 ml-1" />
                </>
              ) : (
                <>
                  Show past attempts ({pastAttemptOrders.length})
                  <ChevronDown className="h-3.5 w-3.5 ml-1" />
                </>
              )}
            </Button>
          )}
        </div>

        {displayedOrders.length > 0 && (
          <div className="space-y-2.5 border-t pt-3">
            {displayedOrders.map((order) => (
              <div
                key={order.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card/60 px-3.5 py-2.5 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">
                      {order.planName || order.planSlug} • ₹{order.expectedAmountInr.toLocaleString("en-IN")}
                    </span>
                    {order.status === "VERIFIED" ? (
                      <Badge className="bg-emerald-500 text-slate-950">
                        <CheckCircle2 className="h-3 w-3 mr-1" />
                        Paid
                      </Badge>
                    ) : (
                      <Badge
                        variant={
                          order.status === "FAILED" || order.status === "REJECTED"
                            ? "destructive"
                            : "secondary"
                        }
                      >
                        {statusBadgeLabel(order.status)}
                      </Badge>
                    )}
                  </div>
                  <p className="text-muted-foreground">
                    {liveStatusLabel(order.status)}
                    {order.utrReference ? ` • UTR: ${order.utrReference}` : ""}
                  </p>
                </div>
                {order.checkoutUrl && order.status === "PENDING" && (
                  <Button asChild size="sm" variant="default">
                    <a href={order.checkoutUrl} target="_blank" rel="noopener noreferrer">
                      Open UPI Payment Page
                      <ExternalLink className="h-3.5 w-3.5 ml-1.5" />
                    </a>
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
