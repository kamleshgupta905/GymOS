import { NextRequest } from "next/server";
import {
  getGymSlugHandler,
  patchGymSlugHandler,
} from "@/domains/tenancy/handlers/gym-slug";

export async function GET(request: NextRequest) {
  return getGymSlugHandler(request);
}

export async function PATCH(request: NextRequest) {
  return patchGymSlugHandler(request);
}
