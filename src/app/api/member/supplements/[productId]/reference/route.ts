import { NextRequest, NextResponse } from "next/server";
import { requireMember } from "@/domains/member-auth/session";
import { ApiErrors, successResponse } from "@/lib/api-response";

import { getProductMarketplaceReference } from "@/domains/commerce/marketplace-reference";

/** Member opens reference only when viewing a product (no background scraping). */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ productId: string }> },
) {
  const session = await requireMember(request);
  if (session instanceof NextResponse) return session;

  const { productId } = await params;
  const ref = await getProductMarketplaceReference(session.gymId, productId);
  if (!ref) return ApiErrors.notFound("Product");

  if (!ref.referenceUrl) {
    return successResponse({
      ...ref,
      message: "No reference link on file. Ask the front desk.",
    });
  }

  return successResponse(ref);
}
