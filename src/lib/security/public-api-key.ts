import { timingSafeEqual } from "crypto";
import type { NextRequest } from "next/server";

export function verifyPublicApiKey(request: NextRequest): boolean {
  const expected = process.env.PUBLIC_API_KEY?.trim();
  const provided = request.headers.get("x-api-key")?.trim();
  if (!expected || !provided) return false;

  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
