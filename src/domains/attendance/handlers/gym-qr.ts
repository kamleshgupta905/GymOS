import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
import { requireAuthorizedGymContext } from "@/lib/rbac/route-guard";
import { createGymAttendanceQr } from "../gym-qr";
export async function GET(request: NextRequest) {
  const context = await requireAuthorizedGymContext(request, {
    permission: "canEditMembers",
  });
  if (context instanceof NextResponse) return context;
  const qr = createGymAttendanceQr(context.gymId);
  return NextResponse.json(
    {
      ...qr,
      qrImage: await QRCode.toDataURL(qr.qrData, { width: 300, margin: 3 }),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
