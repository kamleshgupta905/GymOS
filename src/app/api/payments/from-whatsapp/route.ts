import type { NextRequest } from "next/server";
import { requireActiveSessionWriteAccess } from "@/lib/saas/request-guard";
import { importPaymentsFromWhatsAppHandler } from "@/domains/payments/handlers/import-payments-from-whatsapp";

export async function POST(request: NextRequest) {
  const blocked = await requireActiveSessionWriteAccess(request);
  if (blocked) return blocked;
  return importPaymentsFromWhatsAppHandler(request);
}
