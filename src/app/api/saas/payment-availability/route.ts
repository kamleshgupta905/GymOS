import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getYoupiPaymentAvailability } from "@/lib/saas/youpi-pg/provider";
import {
  getPaylumaPaymentAvailability,
  isPaylumaConfigured,
} from "@/lib/saas/payluma/provider";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  const availability = isPaylumaConfigured()
    ? await getPaylumaPaymentAvailability()
    : await getYoupiPaymentAvailability();
  return NextResponse.json(availability, {
    headers: { "Cache-Control": "no-store" },
  });
}
