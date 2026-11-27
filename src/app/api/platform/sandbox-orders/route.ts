import { NextRequest } from "next/server";
import { platformSandboxOrdersGetHandler } from "@/domains/platform/super-admin/sandbox-handlers";

export async function GET(request: NextRequest) {
  return platformSandboxOrdersGetHandler(request);
}
