/**
 * Modified for GymOS Phase 1: Replaced Upstash Redis with PostgreSQL atomic
 * rate limiting (`pg-rate-limit.ts`) and fail-safe in-memory fallback.
 */
import type { Tier } from "./rate-limit";
import { checkPostgresRateLimit } from "./pg-rate-limit";

type LimitResult = { ok: boolean; remaining: number; resetIn: number };

export async function edgeRateLimit(
  identifier: string,
  path: string,
  tier: Tier = "moderate",
): Promise<LimitResult> {
  const res = await checkPostgresRateLimit(identifier, path, tier);
  return {
    ok: res.ok,
    remaining: res.remaining,
    resetIn: res.resetIn,
  };
}
