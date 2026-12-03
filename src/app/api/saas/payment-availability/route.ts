import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getYoupiPaymentAvailability } from "@/lib/saas/youpi-pg/provider";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  return NextResponse.json(await getYoupiPaymentAvailability(), {
    headers: { "Cache-Control": "no-store" },
  });
}
