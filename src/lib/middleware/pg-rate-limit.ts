/**
 * GymOS Phase 1: Durable PostgreSQL atomic rate limiter with fail-safe in-memory fallback.
 * Uses a single atomic INSERT ... ON CONFLICT DO UPDATE against "RateLimitBucket"
 * so concurrent serverless requests cannot race past the window limit.
 */
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createLogger } from "@/lib/logger";
import {
  getIdentifier,
  getPath,
  LIMITS,
  rateLimit,
  type Tier,
} from "./rate-limit";

const logger = createLogger("pg-rate-limit");

export type DurableRateLimitResult = {
  ok: boolean;
  remaining: number;
  resetIn: number;
  source: "postgres" | "fallback";
};

type BucketRow = {
  count: number;
  windowExpiresAt: Date;
};

let lastFallbackWarnAt = 0;

function warnFallbackOnce(error: unknown) {
  const now = Date.now();
  if (now - lastFallbackWarnAt < 60_000) return;
  lastFallbackWarnAt = now;
  logger.warn("PostgreSQL rate limit unavailable; falling back to in-memory limiter", {
    error: error instanceof Error ? error.message : String(error),
  });
}

export async function checkPostgresRateLimit(
  identifier: string,
  path: string,
  tier: Tier = "moderate",
): Promise<DurableRateLimitResult> {
  const { windowMs, maxRequests } = LIMITS[tier];
  const key = `${tier}:${identifier}:${path}`;

  try {
    const rows = await prisma.$queryRaw<BucketRow[]>(
      Prisma.sql`
        INSERT INTO "RateLimitBucket" ("key", "count", "windowExpiresAt", "updatedAt")
        VALUES (${key}, 1, NOW() + (${windowMs} * INTERVAL '1 millisecond'), NOW())
        ON CONFLICT ("key") DO UPDATE
        SET
          "count" = CASE
            WHEN "RateLimitBucket"."windowExpiresAt" <= NOW() THEN 1
            ELSE "RateLimitBucket"."count" + 1
          END,
          "windowExpiresAt" = CASE
            WHEN "RateLimitBucket"."windowExpiresAt" <= NOW()
              THEN NOW() + (${windowMs} * INTERVAL '1 millisecond')
            ELSE "RateLimitBucket"."windowExpiresAt"
          END,
          "updatedAt" = NOW()
        RETURNING "count", "windowExpiresAt"
      `,
    );

    const row = rows?.[0];
    if (!row) {
      throw new Error("Empty result from RateLimitBucket upsert");
    }

    const count = Number(row.count);
    const expiresMs = new Date(row.windowExpiresAt).getTime();
    const resetIn = Math.max(1, Math.ceil((expiresMs - Date.now()) / 1000));
    const remaining = Math.max(0, maxRequests - count);

    return {
      ok: count <= maxRequests,
      remaining,
      resetIn,
      source: "postgres",
    };
  } catch (error) {
    warnFallbackOnce(error);
    const fallback = rateLimit(identifier, path, tier);
    return { ...fallback, source: "fallback" };
  }
}

export async function cleanupExpiredRateLimits(): Promise<{
  ok: boolean;
  deletedCount: number;
}> {
  try {
    const deletedCount = await prisma.$executeRaw(
      Prisma.sql`DELETE FROM "RateLimitBucket" WHERE "windowExpiresAt" <= NOW()`,
    );
    return { ok: true, deletedCount: Number(deletedCount) || 0 };
  } catch (error) {
    warnFallbackOnce(error);
    return { ok: false, deletedCount: 0 };
  }
}

export async function withDurableRateLimit(
  request: Request,
  tier: Tier = "strict",
): Promise<NextResponse | null> {
  const id = getIdentifier(request);
  const path = getPath(request);
  const { ok, remaining, resetIn } = await checkPostgresRateLimit(id, path, tier);

  if (!ok) {
    return NextResponse.json(
      {
        success: false,
        error: "Too many requests",
        code: "RATE_LIMITED",
        retryAfter: resetIn,
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(resetIn),
          "X-RateLimit-Remaining": String(remaining),
          "X-RateLimit-Reset": String(Math.ceil(Date.now() / 1000) + resetIn),
        },
      },
    );
  }
  return null;
}
