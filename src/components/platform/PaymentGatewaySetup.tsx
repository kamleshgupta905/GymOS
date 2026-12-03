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
  return (
    <section className="space-y-4 rounded-lg border bg-card p-5">
      <h2 className="text-lg font-semibold">
        Connect the payment verification phone
      </h2>
      <p className="text-sm">
        {availability?.available
          ? "Bank verification is online. UPI checkout is available."
          : "Bank verification is offline. Pair the Android phone that receives credit notifications for the platform’s receiving bank account."}
      </p>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={acknowledged}
          onChange={(e) => setAcknowledged(e.target.checked)}
          className="mt-1"
        />
        I authorize this phone to send bank payment notifications to the GymOS
        payment gateway for payment verification.
      </label>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!acknowledged || busy} onClick={() => void prepare()}>
          {busy ? "Preparing…" : "Show phone pairing QR"}
        </Button>
        <Button variant="outline" onClick={() => void mutate()}>
          Check connection
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {pairing && (
        <div className="space-y-3 text-sm">
          <ol className="list-inside list-decimal space-y-2">
            <li>
              On the receiving Android phone, install{" "}
              <a
                href={pairing.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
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
              Open the observer, choose Scan QR, and scan the private QR below.
            </li>
            <li>
              Keep the phone online. Check connection here; billing resumes when
              a real heartbeat arrives.
            </li>
          </ol>
          <Image
            src={pairing.qrImage}
            alt="Private payment phone pairing QR"
            width={600}
            height={600}
            unoptimized
            className="mx-auto h-auto max-w-full"
          />
          <p>
            Keep this QR private. It grants phone enrollment access. This view
            closes after ten minutes.
          </p>
        </div>
      )}
    </section>
  );
}
