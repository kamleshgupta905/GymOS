import { NextRequest } from "next/server";
import { getOAuthOnboardingHandoffHandler } from "@/domains/identity/handlers/oauth-onboarding";

export async function GET(request: NextRequest) {
  return getOAuthOnboardingHandoffHandler(request);
}
