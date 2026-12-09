"use client";

import { Button } from "@/components/ui/button";
import { usePaymentAvailability } from "@/components/saas/payment-availability";

export function PaymentGatewaySetup() {
  const { data: availability, mutate } = usePaymentAvailability();
  const isOnline = availability?.available === true;
  const isTestMode = availability?.mode === "test";

  return (
    <section className="space-y-4 rounded-xl border bg-card p-5 shadow-xs transition-all">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className={`size-2.5 rounded-full ${
              isOnline
                ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                : "bg-amber-500"
            }`}
          />
          <h2 className="text-base font-semibold">Payluma Direct UPI Gateway</h2>
        </div>
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
            isOnline
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700"
              : "border-amber-500/35 bg-amber-500/10 text-amber-700"
          }`}
        >
          {isOnline ? (isTestMode ? "Test Mode Online" : "Live Online") : "Offline"}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {availability?.message ||
          "Payluma is configured as the instant UPI payment gateway for subscriptions and member renewals."}
      </p>
      <div className="space-y-3 rounded-lg border bg-muted/30 p-3.5 text-xs text-muted-foreground">
        <p>
          Webhook endpoint:{" "}
          <code className="rounded bg-background px-1.5 py-0.5 font-mono text-foreground">
            /api/webhooks/payluma
          </code>
        </p>
        <p>
          Manage live/test API keys, website approval, and bank alerts in your{" "}
          <a
            href="https://payluma.in/dashboard/developers"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-primary underline"
          >
            Payluma Dashboard
          </a>
          .
        </p>
        <div>
          <Button size="sm" variant="outline" onClick={() => void mutate()}>
            Check connection
          </Button>
        </div>
      </div>
    </section>
  );
}
