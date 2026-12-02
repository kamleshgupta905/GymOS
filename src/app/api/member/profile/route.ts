import { NextRequest } from "next/server";
import { GET as getHandler } from "@/domains/member-auth/handlers/member-profile";
export async function GET(request: NextRequest) {
  return getHandler(request);
}
