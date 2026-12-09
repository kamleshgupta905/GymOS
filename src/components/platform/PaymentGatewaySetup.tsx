"use client";
import { useEffect, useState } from "react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { usePaymentAvailability } from "@/components/saas/payment-availability";
export function PaymentGatewaySetup() {
  const { data: availability, mutate } = usePaymentAvailability();
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pairing, setPairing] = useState<{
    qrImage: string;
    expiresAt: number;
    downloadUrl: string;
  } | null>(null);
  useEffect(() => {
    if (!pairing) return;
    const timer = setTimeout(
      () => setPairing(null),
      Math.max(0, pairing.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [pairing]);
  async function prepare() {
    setBusy(true);
    setError("");
    setPairing(null);
    try {
      const response = await fetch("/api/platform/payment-gateway/pairing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgeBankNotifications: acknowledged }),
        signal: AbortSignal.timeout(12000),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || "Phone pairing unavailable");
      setPairing(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Phone pairing unavailable");
    } finally {
      setBusy(false);
    }
  }
  const isPayluma = availability?.provider === "PAYLUMA";

  return (
    <section className="space-y-4 rounded-xl border bg-card p-5 shadow-xs transition-all">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className={`size-2.5 rounded-full ${
              availability?.available
                ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                : "bg-amber-500"
            }`}
          />
          <h2 className="text-base font-semibold">
            {isPayluma
              ? "Payluma Direct UPI Gateway"
              : "Connect the payment verification phone"}
          </h2>
        </div>
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
            availability?.available
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700"
              : "border-amber-500/35 bg-amber-500/10 text-amber-700"
          }`}
        >
          {availability?.available
            ? isPayluma && availability.mode === "test"
              ? "Test Mode Online"
              : "Online"
            : "Offline"}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {isPayluma
          ? availability?.message ||
            "Payluma is configured for direct UPI payment verification."
          : availability?.available
            ? "Bank verification is online. UPI checkout is available."
            : "Bank verification is offline. Pair the Android phone that receives credit notifications for the platform’s receiving bank account."}
      </p>
      {isPayluma ? (
        <div className="space-y-3 rounded-lg border bg-muted/30 p-3.5 text-xs text-muted-foreground">
          <p>
            Webhook endpoint:{" "}
            <code className="rounded bg-background px-1.5 py-0.5 font-mono text-foreground">
              /api/webhooks/payluma
            </code>
          </p>
          <p>
            Manage live/test keys, website approval, and bank alerts directly in your{" "}
            <a
              href="https://payluma.in/dashboard/onboarding"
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
      ) : (
        <>
          <label className="flex items-start gap-2.5 rounded-lg border bg-muted/30 p-3 text-xs sm:text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0"
            />
            <span>
              I authorize this phone to send bank payment notifications to the GymOS
              payment gateway for payment verification.
            </span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!acknowledged || busy} onClick={() => void prepare()}>
              {busy ? "Preparing…" : "Show phone pairing QR"}
            </Button>
            <Button size="sm" variant="outline" onClick={() => void mutate()}>
              Check connection
            </Button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
      {pairing && (
        <div className="grid gap-5 rounded-xl border bg-muted/20 p-4 md:grid-cols-2 md:items-center motion-safe:animate-[dashboard-enter_200ms_ease-out]">
          <ol className="list-inside list-decimal space-y-2 text-xs sm:text-sm text-muted-foreground">
            <li>
              On the receiving Android phone, install{" "}
              <a
                href={pairing.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-primary underline"
              >
                YouPI Observer
              </a>
              .
            </li>
            <li>
              Allow bank SMS/notification access and background operation in
              Android settings.
            </li>
            <li>
              Open the observer, choose Scan QR, and scan the private QR.
            </li>
            <li>
              Keep the phone online. Billing resumes when a real heartbeat arrives.
            </li>
          </ol>
          <div className="space-y-2 text-center">
            <div className="mx-auto inline-block rounded-xl border bg-white p-3 shadow-xs">
              <Image
                src={pairing.qrImage}
                alt="Private payment phone pairing QR"
                width={260}
                height={260}
                unoptimized
                className="mx-auto h-auto max-w-[220px] sm:max-w-[260px]"
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              Private enrollment QR · closes automatically after 10 minutes.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
