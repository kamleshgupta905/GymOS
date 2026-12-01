import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { getCronSecret } from "@/lib/app-env";

export function verifyCronRequest(request: NextRequest): boolean {
  const secret = getCronSecret();
  if (!secret) return false;
  const actual = Buffer.from(request.headers.get("authorization") ?? "", "utf8");
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
