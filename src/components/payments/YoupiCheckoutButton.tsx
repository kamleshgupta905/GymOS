"use client";

import { useEffect, useState } from "react";
import Script from "next/script";
import { CheckCircle2, ExternalLink, Loader2, QrCode, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatDate } from "@/lib/utils";

const DEFAULT_YOUPI_BASE_URL =
  process.env.NEXT_PUBLIC_YOUPI_BASE_URL || "https://13-54-6-1.sslip.io";

declare global {
  interface Window {
    Youpi?: {
      pay?: (options: Record<string, unknown>) => void;
    };
  }
}

export interface YoupiTransactionResult {
  id: string;
  orderId: string;
  planId: string;
  status: string;
  utrNumber: string | null;
  amount: number;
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
  label = "Pay via YouPI-PG (Instant UPI)",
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
  const [creating, setCreating] = useState(false);
  const [activeOrderId, setActiveOrderId] = useState<string>("");
  const [tx, setTx] = useState<YoupiTransactionResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isSettled =
    tx?.status === "OBSERVED_SUCCESS" || tx?.status === "VERIFIED";

  useEffect(() => {
    if (!activeOrderId || isSettled || tx?.status === "FAILED" || tx?.status === "EXPIRED") {
      return;
    }

    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/payments/status/${encodeURIComponent(activeOrderId)}`);
        if (!res.ok) return;
        const data = await res.json();
        const latest = data.transaction as YoupiTransactionResult | undefined;
        if (!latest) return;
        setTx(latest);
        if (latest.status === "OBSERVED_SUCCESS" || latest.status === "VERIFIED") {
          clearInterval(timer);
          toast.success(
            `Payment confirmed${latest.utrNumber ? ` (UTR ${latest.utrNumber})` : ""}. Pass unlocked!`,
          );
          onPaid?.(latest);
        } else if (latest.status === "FAILED" || latest.status === "EXPIRED") {
          clearInterval(timer);
        }
      } catch {
        // Retry cleanly on next 3s interval
      }
    }, 3000);

    return () => clearInterval(timer);
  }, [activeOrderId, isSettled, tx?.status, onPaid]);

  const startCheckout = async () => {
    if (!memberId || !planId || !Number.isFinite(amount) || amount <= 0) {
      toast.error("Select a valid member, plan, and amount first.");
      return;
    }

    setCreating(true);
    setError(null);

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
      const data = await res.json();
      if (!res.ok || !data.transaction) {
        const msg = data.error || "Failed to initialize YouPI-PG order.";
        setError(msg);
        toast.error(msg);
        return;
      }

      const created = data.transaction as YoupiTransactionResult;
      setTx(created);
      setActiveOrderId(created.orderId);

      if (typeof window !== "undefined" && typeof window.Youpi?.pay === "function") {
        window.Youpi.pay({
          orderId: created.orderId,
          order_id: created.orderId,
          paymentId: created.youpiPaymentId ?? undefined,
          checkoutUrl: created.checkoutUrl ?? undefined,
          portalUrl: DEFAULT_YOUPI_BASE_URL,
          apiUrl: DEFAULT_YOUPI_BASE_URL,
          amount: created.amount,
          currency: "INR",
          name: "Gym OS",
          description: created.planName || "Membership Renewal",
          customer: {
            name: customerName || created.memberName || "Member",
            phone: customerPhone || "",
          },
        });
      } else if (created.checkoutUrl && typeof window !== "undefined") {
        window.open(created.checkoutUrl, "_blank", "noopener,noreferrer");
      }
    } catch {
      setError("Network error contacting YouPI-PG checkout.");
      toast.error("Network error contacting YouPI-PG checkout.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-3">
      <Script
        src={`${DEFAULT_YOUPI_BASE_URL}/youpi.js`}
        strategy="afterInteractive"
        data-api-url={DEFAULT_YOUPI_BASE_URL}
        data-portal-url={DEFAULT_YOUPI_BASE_URL}
        data-name="Gym OS"
      />

      <Button
        type="button"
        disabled={disabled || creating}
        onClick={startCheckout}
        data-youpi-pay="true"
        data-amount={amount}
        data-order-id={activeOrderId || "pending"}
        data-customer-name={customerName || ""}
        data-customer-phone={customerPhone || ""}
        className={className}
      >
        {creating ? (
          <Loader2 className="h-4 w-4 animate-spin mr-2" />
        ) : (
          <QrCode className="h-4 w-4 mr-2" />
        )}
        {label}
      </Button>

      {error && (
        <p className="text-xs text-destructive font-medium">{error}</p>
      )}

      {tx && !isSettled && (
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-foreground flex items-center gap-1.5">
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-600" />
              Awaiting live UPI confirmation ({tx.status})
            </span>
            <span className="font-mono text-muted-foreground">{tx.orderId}</span>
          </div>
          {tx.checkoutUrl && (
            <a
              href={tx.checkoutUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 underline font-medium"
            >
              Open YouPI Checkout Window <ExternalLink className="h-3 w-3" />
            </a>
          )}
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
