import { NextRequest } from "next/server";
import { GET as getHandler } from "@/domains/attendance/handlers/gym-qr";
export async function GET(request: NextRequest) {
  return getHandler(request);
}
