import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { ApiErrors } from "@/lib/api-handler";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { getGymContext, GymContextError } from "@/domains/tenancy";
import {
  clearWorkspaceSampleDataIfActive,
  ensureWorkspaceSampleDataIfEmpty,
  getWorkspaceSampleStatus,
} from "@/lib/demo/workspace-sample-data";

export async function GET(request: NextRequest) {
  const rl = withRateLimit(request, "lenient");
  if (rl) return rl;

  try {
    const session = await auth();
    if (!session?.user?.id) return ApiErrors.unauthorized();
    const { gymId } = await getGymContext(request);
    const status = await getWorkspaceSampleStatus(gymId);
    return NextResponse.json({ success: true, ...status });
  } catch (e) {
    if (e instanceof GymContextError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    return ApiErrors.internal("Failed to check workspace sample data status");
  }
}

export async function POST(request: NextRequest) {
  const rl = withRateLimit(request, "moderate");
  if (rl) return rl;

  try {
    const session = await auth();
    if (!session?.user?.id) return ApiErrors.unauthorized();
    const { gymId } = await getGymContext(request);
    const seeded = await ensureWorkspaceSampleDataIfEmpty(gymId, session.user.id);
    return NextResponse.json({ success: true, active: seeded });
  } catch (e) {
    if (e instanceof GymContextError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    return ApiErrors.internal("Failed to initialize workspace sample data");
  }
}

export async function DELETE(request: NextRequest) {
  const rl = withRateLimit(request, "moderate");
  if (rl) return rl;

  try {
    const session = await auth();
    if (!session?.user?.id) return ApiErrors.unauthorized();
    const { gymId } = await getGymContext(request);
    const cleared = await clearWorkspaceSampleDataIfActive(gymId);
    return NextResponse.json({ success: true, cleared, active: false });
  } catch (e) {
    if (e instanceof GymContextError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    return ApiErrors.internal("Failed to clear workspace sample data");
  }
}
