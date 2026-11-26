import { NextRequest } from "next/server";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import {
  deleteMemberPhotoHandler,
  uploadMemberPhotoHandler,
} from "@/domains/members/handlers/member-photo";

export async function POST(request: NextRequest) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;
  return uploadMemberPhotoHandler(request);
}

export async function DELETE(request: NextRequest) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;
  return deleteMemberPhotoHandler(request);
}
