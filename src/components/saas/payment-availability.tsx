"use client";
import Link from "next/link";
import useSWR from "swr";
import type { YoupiPaymentAvailability } from "@/lib/saas/youpi-pg/provider";
import { SUPPORT_WHATSAPP_URL } from "@/lib/site-config";
import { Button } from "@/components/ui/button";

async function fetchAvailability(
  url: string,
): Promise<YoupiPaymentAvailability> {
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok)
    throw new Error("Payment availability could not be checked");
  return response.json();
}
export function usePaymentAvailability() {
  return useSWR("/api/saas/payment-availability", fetchAvailability, {
    refreshInterval: 30000,
    revalidateOnFocus: true,
  });
}
export function PaymentAvailabilityNotice({
  isSuperAdmin = false,
}: {
  isSuperAdmin?: boolean;
}) {
  const { data, error, isLoading, isValidating, mutate } =
    usePaymentAvailability();
  if (data?.available && !error) return null;
  return (
    <div
      role="status"
      className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
    >
      <p className="font-semibold">
        {isLoading
          ? "Checking UPI availability…"
          : "UPI payments are currently paused"}
      </p>
      {!isLoading && (
        <>
          <p>
            {error
              ? "Payment availability could not be checked. Please retry or contact support."
              : data?.message}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isValidating}
              onClick={() => void mutate()}
            >
              Check again
            </Button>
            {isSuperAdmin && (
              <Link
                href="/super-admin?tab=payments"
                className="font-medium underline"
              >
                Pair verification phone →
              </Link>
            )}
            <a
              className="underline"
              href={SUPPORT_WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              WhatsApp support
            </a>
          </div>
        </>
      )}
    </div>
  );
}
