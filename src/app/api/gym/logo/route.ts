import { NextRequest } from "next/server";
import { withDurableRateLimit } from "@/lib/middleware/pg-rate-limit";
import {
  deleteGymLogoHandler,
  uploadGymLogoHandler,
} from "@/domains/tenancy/handlers/gym-logo";

export async function POST(request: NextRequest) {
  const rl = await withDurableRateLimit(request, "strict");
  if (rl) return rl;
  return uploadGymLogoHandler(request);
}

export async function DELETE(request: NextRequest) {
  const rl = await withDurableRateLimit(request, "strict");
  if (rl) return rl;
  return deleteGymLogoHandler(request);
}
