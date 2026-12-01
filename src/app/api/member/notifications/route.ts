import { NextRequest } from "next/server";
import {
  GET as getHandler,
  POST as postHandler,
} from "@/domains/member-auth/handlers/member-notifications";
export async function GET(request: NextRequest) {
  return getHandler(request);
}
export async function POST(request: NextRequest) {
  return postHandler(request);
}
