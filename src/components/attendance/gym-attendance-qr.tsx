"use client";
import Image from "next/image";
import useSWR from "swr";
import { Button } from "@/components/ui/button";
async function fetchQr(url: string) {
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(
      typeof data.error === "string"
        ? data.error
        : "The attendance QR could not be loaded",
    );
  return data as { qrImage: string; expiresAt: string };
}
export function GymAttendanceQr() {
  const { data, error, isValidating, mutate } = useSWR(
    "/api/attendance/gym-qr",
    fetchQr,
    { refreshInterval: 60000, revalidateOnFocus: true },
  );
  const expired = !!data && Date.parse(data.expiresAt) <= Date.now();
  return (
    <section id="gym-qr" className="scroll-mt-24 space-y-2 rounded-xl border bg-card p-4">
      <h2 className="font-semibold">Gym attendance QR</h2>
      <p className="text-sm text-muted-foreground">
        Members scan this at reception from their member app.
      </p>
      {data && !expired ? (
        <Image
          src={data.qrImage}
          alt="Gym attendance QR for members to scan"
          width={300}
          height={300}
          unoptimized
          className="mx-auto h-auto w-full max-w-[240px]"
        />
      ) : (
        <p role="status">
          {expired
            ? "This QR has expired. Refresh it before members scan."
            : error
              ? "QR unavailable"
              : "Loading attendance QR…"}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error.message}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Updates every minute
        </p>
        <Button
          variant="outline"
          disabled={isValidating}
          onClick={() => void mutate()}
        >
          Refresh QR
        </Button>
      </div>
    </section>
  );
}
