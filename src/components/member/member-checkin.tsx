"use client";
import { useRef, useState } from "react";
import { QrScanner } from "./qr-scanner";
import { Button } from "@/components/ui/button";
export function MemberCheckIn({
  onRecorded,
}: {
  onRecorded: () => void | Promise<void>;
}) {
  const [action, setAction] = useState<"checkin" | "checkout">("checkin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const attempt = useRef<{
    qrData: string;
    action: string;
    requestId: string;
  } | null>(null);
  async function scan(qrData: string) {
    if (busy) return;
    if (
      !attempt.current ||
      attempt.current.qrData !== qrData ||
      attempt.current.action !== action
    )
      attempt.current = { qrData, action, requestId: crypto.randomUUID() };
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/member/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(attempt.current),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : "Attendance could not be saved",
        );
      setNotice(data.message);
      attempt.current = null;
      await onRecorded();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Connection failed. Scan again to retry safely.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-4 rounded-lg border p-5">
      <h2 className="text-lg font-semibold">Mark attendance</h2>
      <p className="text-sm text-muted-foreground">
        Choose an action, then scan the gym QR displayed at reception.
      </p>
      <div className="flex gap-2">
        <Button
          aria-pressed={action === "checkin"}
          variant={action === "checkin" ? "default" : "outline"}
          disabled={busy}
          onClick={() => setAction("checkin")}
        >
          Check in
        </Button>
        <Button
          aria-pressed={action === "checkout"}
          variant={action === "checkout" ? "default" : "outline"}
          disabled={busy}
          onClick={() => setAction("checkout")}
        >
          Check out
        </Button>
      </div>
      <QrScanner onScan={(value) => void scan(value)} disabled={busy} />
      {busy && <p role="status">Saving attendance…</p>}
      {notice && (
        <p role="status" className="font-medium text-emerald-700">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
