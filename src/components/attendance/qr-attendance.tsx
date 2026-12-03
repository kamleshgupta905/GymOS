"use client";
import { useState } from "react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { QrScanner } from "@/components/member/qr-scanner";
type Result = {
  message: string;
  member: { name: string };
  action: "checkin" | "checkout";
};
export function QRAttendance({
  memberId,
  memberName,
  onRecorded,
}: {
  memberId?: string;
  memberName?: string;
  onRecorded?: () => void;
}) {
  const [qrImage, setQrImage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  async function generate() {
    if (!memberId) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/attendance/qr?memberId=${encodeURIComponent(memberId)}`,
        { cache: "no-store" },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : "QR could not be generated",
        );
      const { default: QRCode } = await import("qrcode");
      setQrImage(
        await QRCode.toDataURL(data.qrData, { width: 256, margin: 3 }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "QR unavailable");
    } finally {
      setBusy(false);
    }
  }
  async function scan(qrData: string) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/attendance/qr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ qrData }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : "Attendance could not be saved",
        );
      setResult(data);
      onRecorded?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Scan failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-4 rounded-lg border p-5">
      <h2 className="text-lg font-semibold">Front desk scanner</h2>
      <p className="text-sm text-muted-foreground">
        Scan a member’s personal QR to record their visit. Members can also scan
        the gym QR above from their own app.
      </p>
      <QrScanner
        onScan={(value) => void scan(value)}
        disabled={busy}
        buttonLabel="Scan member QR"
      />
      {result && (
        <p role="status" className="font-medium">
          {result.member.name}: {result.message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {memberId && (
        <details>
          <summary className="cursor-pointer text-sm underline">
            Show personal QR for {memberName}
          </summary>
          <Button
            className="mt-3"
            variant="outline"
            disabled={busy}
            onClick={() => void generate()}
          >
            Generate member QR
          </Button>
          {qrImage && (
            <Image
              src={qrImage}
              alt={`${memberName} personal attendance QR`}
              width={256}
              height={256}
              unoptimized
              className="mx-auto mt-3"
            />
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            This personal QR expires after five minutes.
          </p>
        </details>
      )}
    </section>
  );
}
