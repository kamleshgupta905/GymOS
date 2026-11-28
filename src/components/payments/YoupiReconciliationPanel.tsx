"use client";

import { useState } from "react";
import useSWR from "swr";
import { CheckCircle2, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { swrFetcher } from "@/lib/swr/fetcher";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { YoupiTransactionResult } from "./YoupiCheckoutButton";

interface TransactionRow extends YoupiTransactionResult {
  memberPhone: string | null;
  createdAt: string;
  appliedPaymentId: string | null;
}

const STATUS_BADGES: Record<string, string> = {
  PENDING: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30",
  OBSERVED_SUCCESS: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  VERIFIED: "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30",
  FAILED: "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/30",
  EXPIRED: "bg-muted text-muted-foreground border-border",
};

export function YoupiReconciliationPanel({
  isAdmin,
  onVerified,
}: {
  isAdmin: boolean;
  onVerified?: () => void;
}) {
  const { data, isLoading, mutate } = useSWR<{ transactions: TransactionRow[] }>(
    "/api/payments/transactions",
    swrFetcher,
  );
  const [verifyingOrderId, setVerifyingOrderId] = useState<string | null>(null);
  const [utrDraft, setUtrDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const transactions = data?.transactions ?? [];

  const handleManualVerify = async (orderId: string) => {
    const clean = utrDraft.trim();
    if (clean.length < 6) {
      toast.error("Enter a valid UTR reference (minimum 6 characters).");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/payments/transactions/${encodeURIComponent(orderId)}/verify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ utrNumber: clean }),
        },
      );
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error || "Manual verification failed.");
        return;
      }
      toast.success("UTR verified and membership pass updated.");
      setVerifyingOrderId(null);
      setUtrDraft("");
      await mutate();
      onVerified?.();
    } catch {
      toast.error("Network error during UTR verification.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="bg-card rounded-lg shadow-md border border-border overflow-hidden">
      <div className="px-4 py-3 border-b border-border bg-muted/30 flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-card-foreground">
            YouPI-PG UPI Reconciliation
          </h3>
          <p className="text-xs text-muted-foreground">
            Automated bank-SMS verified UPI orders and Admin manual UTR fallback
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void mutate()}
          className="gap-1.5"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {isLoading ? (
        <div className="p-12 text-center">
          <Loader2 className="h-7 w-7 animate-spin mx-auto text-muted-foreground" />
        </div>
      ) : transactions.length === 0 ? (
        <div className="p-12 text-center text-sm text-muted-foreground">
          No YouPI-PG UPI checkout transactions yet. Initiate a payment from a member renewal or plans page.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-border text-sm">
            <thead className="bg-muted/40">
              <tr>
                <th className="px-4 py-2.5 text-left text-xs font-semibold uppercase">Order</th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold uppercase">Member</th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold uppercase">Plan &amp; Amount</th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold uppercase">UTR Number</th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold uppercase">Status</th>
                {isAdmin && (
                  <th className="px-4 py-2.5 text-left text-xs font-semibold uppercase">Action</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {transactions.map((t) => {
                const isEditing = verifyingOrderId === t.orderId;
                return (
                  <tr key={t.id} className="hover:bg-muted/40">
                    <td className="px-4 py-3 font-mono text-xs">
                      <div className="font-semibold text-foreground">{t.orderId}</div>
                      <div className="text-muted-foreground">{formatDate(t.createdAt)}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-foreground">{t.memberName || "—"}</div>
                      <div className="text-xs text-muted-foreground">{t.memberPhone || "—"}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-emerald-600">{formatCurrency(t.amount)}</div>
                      <div className="text-xs text-muted-foreground">{t.planName || t.planId}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {t.utrNumber ? (
                        <span className="font-semibold text-foreground">{t.utrNumber}</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        variant="outline"
                        className={STATUS_BADGES[t.status] || ""}
                      >
                        {t.status}
                      </Badge>
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3">
                        {t.status === "VERIFIED" ? (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-600 font-medium">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Verified
                          </span>
                        ) : isEditing ? (
                          <div className="flex items-center gap-1.5">
                            <Input
                              value={utrDraft}
                              onChange={(e) => setUtrDraft(e.target.value)}
                              placeholder="Enter UTR"
                              className="h-8 w-36 font-mono text-xs"
                            />
                            <Button
                              type="button"
                              size="sm"
                              disabled={submitting}
                              onClick={() => void handleManualVerify(t.orderId)}
                            >
                              {submitting ? <Loader2 className="h-3 w-3 animate-spin" /> : "Confirm"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setVerifyingOrderId(null);
                                setUtrDraft("");
                              }}
                            >
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setVerifyingOrderId(t.orderId);
                              setUtrDraft(t.utrNumber || "");
                            }}
                            className="gap-1.5 text-xs"
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Manual UTR Verify
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
