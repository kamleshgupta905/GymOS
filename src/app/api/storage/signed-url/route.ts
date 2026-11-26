import { NextRequest } from "next/server";
import { withDurableRateLimit } from "@/lib/middleware/pg-rate-limit";
import { createSignedStorageUrlHandler } from "@/domains/tenancy/handlers/storage-signed-url";

export async function POST(request: NextRequest) {
  const rl = await withDurableRateLimit(request, "moderate");
  if (rl) return rl;
  return createSignedStorageUrlHandler(request);
}
