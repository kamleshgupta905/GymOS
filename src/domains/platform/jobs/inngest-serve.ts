import { NextResponse } from "next/server";

function disabledResponse() {
  return NextResponse.json(
    {
      success: false,
      error: "Inngest is disabled in GymOS; background jobs run via PostgreSQL / Supabase scheduled functions.",
      code: "SERVICE_DISABLED",
    },
    { status: 410 },
  );
}

export const GET = disabledResponse;
export const POST = disabledResponse;
export const PUT = disabledResponse;
