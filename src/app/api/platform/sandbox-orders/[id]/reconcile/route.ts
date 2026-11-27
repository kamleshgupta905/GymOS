import { NextRequest } from "next/server";
import { withDurableRateLimit } from "@/lib/middleware/pg-rate-limit";
import { platformSandboxOrderReconcilePostHandler } from "@/domains/platform/super-admin/sandbox-handlers";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const rl = await withDurableRateLimit(request, "strict");
  if (rl) return rl;
  const { id } = await params;
  return platformSandboxOrderReconcilePostHandler(request, id);
}
