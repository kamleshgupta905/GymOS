import type { NextRequest } from "next/server";
import { requireActiveSessionWriteAccess } from "@/lib/saas/request-guard";
import { sendPaymentBillHandler } from "@/domains/payments/handlers/send-payment-bill";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const blocked = await requireActiveSessionWriteAccess(request);
  if (blocked) return blocked;
  const { id } = await params;
  return sendPaymentBillHandler(request, { id });
}
