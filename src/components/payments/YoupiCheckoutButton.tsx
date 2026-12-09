"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, QrCode, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { usePaymentAvailability } from "@/components/saas/payment-availability";
import { formatCurrency, formatDate } from "@/lib/utils";

export interface YoupiTransactionResult {
  id: string;
  orderId: string;
  planId: string;
  provider?: string;
  status: string;
  utrNumber: string | null;
  amount: number;
  amountPayable?: number | null;
  upiLink?: string | null;
  checkoutUrl: string | null;
  youpiPaymentId: string | null;
  memberName: string | null;
  planName: string | null;
  membershipExpiryDate: string | null;
}

export function YoupiCheckoutButton({
  memberId,
  planId,
  amount,
  customerName,
  customerPhone,
  label,
  disabled = false,
  className,
  onPaid,
}: {
  memberId: string;
  planId: string;
  amount: number;
  customerName?: string;
  customerPhone?: string;
  label?: string;
  disabled?: boolean;
  className?: string;
  onPaid?: (tx: YoupiTransactionResult) => void;
}) {
  const availability = usePaymentAvailability();
  const resolvedLabel = label ?? "Pay via UPI (Payluma)";
  const isGatewayPaused = Boolean(availability.data && !availability.data.available);
  const [creating, setCreating] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [activeOrderId, setActiveOrderId] = useState<string>("");
  const [tx, setTx] = useState<YoupiTransactionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [popupNotice, setPopupNotice] = useState<string | null>(null);
  const settledOrderRef = useRef<string | null>(null);
  const onPaidRef = useRef(onPaid);

  useEffect(() => {
    onPaidRef.current = onPaid;
  }, [onPaid]);

  const isSettled =
    tx?.status === "OBSERVED_SUCCESS" || tx?.status === "VERIFIED";

  const pollOrderStatus = useCallback(async (orderId: string) => {
    if (!orderId) return;
    setCheckingStatus(true);
    try {
      const res = await fetch(`/api/payments/status/${encodeURIComponent(orderId)}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      const latest = data.transaction as YoupiTransactionResult | undefined;
      if (!latest) return;
      setTx(latest);
      if (
        (latest.status === "OBSERVED_SUCCESS" || latest.status === "VERIFIED") &&
        settledOrderRef.current !== latest.orderId
      ) {
        settledOrderRef.current = latest.orderId;
        toast.success(
          `Payment confirmed${latest.utrNumber ? ` (UTR ${latest.utrNumber})` : ""}. Pass unlocked!`,
        );
        onPaidRef.current?.(latest);
      }
    } catch {
      // Retry cleanly on next interval
    } finally {
      setCheckingStatus(false);
    }
  }, []);

  useEffect(() => {
    if (!activeOrderId || isSettled || tx?.status === "FAILED" || tx?.status === "EXPIRED") {
      return;
    }

    const timer = setInterval(() => {
      void pollOrderStatus(activeOrderId);
    }, 3000);

    return () => clearInterval(timer);
  }, [activeOrderId, isSettled, tx?.status, pollOrderStatus]);

  const startCheckout = async () => {
    if (!memberId || !planId || !Number.isFinite(amount) || amount <= 0) {
      toast.error("Select a valid member, plan, and amount first.");
      return;
    }
    if (isGatewayPaused) {
      const msg = availability.data?.message || "UPI checkout is currently paused.";
      setError(msg);
      toast.error(msg);
      return;
    }

    setCreating(true);
    setError(null);
    setPopupNotice(null);

    try {
      const res = await fetch("/api/payments/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          memberId,
          planId,
          amount,
          customerName,
          customerPhone,
          returnUrl: typeof window !== "undefined" ? window.location.href : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.transaction) {
        if (data.code === "PAYMENT_VERIFICATION_OFFLINE") {
          void availability.mutate();
        }
        const msg = data.error || "Failed to initialize UPI order.";
        setError(msg);
        toast.error(msg);
        return;
      }

      const created = data.transaction as YoupiTransactionResult;
      setTx(created);
      setActiveOrderId(created.orderId);

      if (created.checkoutUrl && typeof window !== "undefined") {
        const popup = window.open(created.checkoutUrl, "_blank", "noopener,noreferrer");
        if (!popup) {
          setPopupNotice(
            "Popup blocked by browser. Click 'Open UPI Payment Page' below to pay.",
          );
        }
      }
    } catch {
      setError("Network error contacting UPI checkout.");
      toast.error("Network error contacting UPI checkout.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-3">

      {isGatewayPaused && (
        <div
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1.5"
        >
          <p className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" />
            UPI payments are currently paused
          </p>
          <p>{availability.data?.message}</p>
          <button
            type="button"
            onClick={() => void availability.mutate()}
            className="font-medium underline text-amber-900 hover:text-amber-700"
          >
            Check again
          </button>
        </div>
      )}

      <Button
        type="button"
        disabled={disabled || creating || isGatewayPaused}
        onClick={startCheckout}
        className={className}
      >
        {creating ? (
          <Loader2 className="h-4 w-4 animate-spin mr-2" />
        ) : (
          <QrCode className="h-4 w-4 mr-2" />
        )}
        {resolvedLabel}
      </Button>

      {error && (
        <p className="text-xs text-destructive font-medium">{error}</p>
      )}

      {popupNotice && (
        <p className="text-xs text-amber-700 dark:text-amber-300 font-medium">{popupNotice}</p>
      )}

      {tx && !isSettled && (
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-foreground flex items-center gap-1.5">
              <RefreshCw
                className={`h-3.5 w-3.5 text-emerald-600 ${
                  tx.status === "FAILED" || tx.status === "EXPIRED" ? "" : "animate-spin"
                }`}
              />
              {tx.status === "FAILED" || tx.status === "EXPIRED"
                ? `Payment ${tx.status.toLowerCase()} — click above to start a new order`
                : `Awaiting live UPI confirmation (${tx.status})`}
            </span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-muted-foreground">{tx.orderId}</span>
              <button
                type="button"
                disabled={checkingStatus}
                onClick={() => void pollOrderStatus(tx.orderId)}
                className="underline text-primary disabled:opacity-50"
              >
                {checkingStatus ? "Checking…" : "Refresh status"}
              </button>
            </div>
          </div>
          {typeof tx.amountPayable === "number" && (
            <p className="text-foreground font-medium">
              Pay exact amount: <span className="font-mono font-bold">₹{tx.amountPayable.toFixed(2)}</span> (auto-matched by Payluma)
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {tx.checkoutUrl && (
              <a
                href={tx.checkoutUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 underline font-medium"
              >
                Open UPI Payment Page <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {tx.upiLink && (
              <a
                href={tx.upiLink}
                className="inline-flex items-center gap-1 text-primary underline font-medium"
              >
                Open UPI App Directly <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>
      )}

      {isSettled && tx && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-1.5 text-sm">
          <div className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
            Digital Receipt — Active Pass Unlocked
          </div>
          <p className="text-xs text-muted-foreground">
            Order <span className="font-mono text-foreground">{tx.orderId}</span> ·{" "}
            {formatCurrency(tx.amount)}
          </p>
          {tx.utrNumber && (
            <p className="text-xs text-foreground">
              UTR Number: <span className="font-mono font-semibold">{tx.utrNumber}</span>
            </p>
          )}
          {tx.membershipExpiryDate && (
            <p className="text-xs text-muted-foreground">
              Next Renewal Date: <span className="font-medium text-foreground">{formatDate(tx.membershipExpiryDate)}</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
