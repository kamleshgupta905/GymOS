import type { NextRequest } from "next/server";
import { createApiHandler } from "@/lib/api-handler";
import {
  createGymBranchHandler,
  listGymsHandler,
} from "@/domains/tenancy/handlers/gyms";

export const GET = createApiHandler(
  (request, { session }) => listGymsHandler(request, session!),
  { rateLimit: "lenient" },
);

export async function POST(request: NextRequest) {
  return createGymBranchHandler(request);
}
