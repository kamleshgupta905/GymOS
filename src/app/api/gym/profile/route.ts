import { NextRequest } from "next/server";
import {
  getGymProfileHandler,
  putGymProfileHandler,
} from "@/domains/tenancy/handlers/gym-profile";

export async function GET(request: NextRequest) {
  return getGymProfileHandler(request);
}

export async function PUT(request: NextRequest) {
  return putGymProfileHandler(request);
}
