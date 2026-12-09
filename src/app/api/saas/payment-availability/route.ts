import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getPaylumaPaymentAvailability } from "@/lib/saas/payluma/provider";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json(
      { success: false, error: "Unauthorized", code: "UNAUTHORIZED" },
      { status: 401 },
    );
  }
  const availability = await getPaylumaPaymentAvailability();
  return NextResponse.json(availability, {
    headers: { "Cache-Control": "no-store" },
  });
}
