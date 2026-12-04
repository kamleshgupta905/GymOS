"use client";
import { useRef, useState } from "react";
import { CheckCircle2, LogIn, LogOut, QrCode } from "lucide-react";
import { QrScanner } from "./qr-scanner";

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
    ) {
      attempt.current = { qrData, action, requestId: crypto.randomUUID() };
    }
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
      if (!response.ok) {
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : "Attendance could not be saved",
        );
      }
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
    <section className="space-y-4 rounded-2xl border bg-card p-5 shadow-xs">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <QrCode className="size-4 text-primary" />
            Mark Attendance
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Pick Check in or Check out, then scan your gym desk QR.
          </p>
        </div>
      </div>

      <div
        role="group"
        aria-label="Attendance mode"
        className="grid grid-cols-2 rounded-xl border bg-muted/60 p-1"
      >
        <button
          type="button"
          aria-pressed={action === "checkin"}
          disabled={busy}
          onClick={() => setAction("checkin")}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-all duration-200 ${
            action === "checkin"
              ? "bg-card text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <LogIn className="size-3.5 text-emerald-600" />
          Check in
        </button>
        <button
          type="button"
          aria-pressed={action === "checkout"}
          disabled={busy}
          onClick={() => setAction("checkout")}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-all duration-200 ${
            action === "checkout"
              ? "bg-card text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <LogOut className="size-3.5 text-amber-600" />
          Check out
        </button>
      </div>

      <QrScanner onScan={(value) => void scan(value)} disabled={busy} />

      {busy && (
        <p role="status" className="text-xs font-medium text-muted-foreground">
          Saving attendance…
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800"
        >
          <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
          {notice}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
        >
          {error}
        </p>
      )}
    </section>
  );
}
