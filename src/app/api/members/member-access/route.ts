import { NextRequest } from "next/server";
import { POST as postHandler } from "@/domains/member-auth/handlers/members-member-access";
export async function POST(request: NextRequest) {
  return postHandler(request);
}
