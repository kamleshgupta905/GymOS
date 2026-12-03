import { NextRequest } from "next/server";
import { pairPaymentGatewayPhoneHandler } from "@/domains/platform/saas/payment-gateway-pairing";
export async function POST(request: NextRequest) {
  return pairPaymentGatewayPhoneHandler(request);
}
