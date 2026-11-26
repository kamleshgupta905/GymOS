import { NextRequest } from "next/server";
import {
  getOAuthOnboardingPreviewHandler,
  postOAuthOnboardingHandler,
} from "@/domains/identity/handlers/oauth-onboarding";

export async function GET(request: NextRequest) {
  return getOAuthOnboardingPreviewHandler(request);
}

export async function POST(request: NextRequest) {
  return postOAuthOnboardingHandler(request);
}
