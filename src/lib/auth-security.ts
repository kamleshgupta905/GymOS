/**
 * Auth Security Module
 * - Brute force protection backed by PostgreSQL RateLimitBucket (with safe memory fallback)
 * - Login attempt tracking & lockout across serverless instances
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createLogger } from "@/lib/logger";

const logger = createLogger("auth-security");

const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const ATTEMPT_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

interface LoginAttempt {
  count: number;
  firstAttemptAt: number;
  lockedUntil: number | null;
}

const loginAttempts = new Map<string, LoginAttempt>();

let lastCleanup = 0;
const CLEANUP_INTERVAL_MS = 60_000;
let lastFallbackWarnAt = 0;

function normalizeLoginIdentifier(identifier: string): string {
  return identifier.trim().toLowerCase();
}

function loginBucketKey(identifier: string): string {
  return `login:attempt:${normalizeLoginIdentifier(identifier)}`;
}

function warnFallbackOnce(error: unknown) {
  const now = Date.now();
  if (now - lastFallbackWarnAt < 60_000) return;
  lastFallbackWarnAt = now;
  logger.warn("PostgreSQL login lockout unavailable; falling back to in-memory tracker", {
    error: error instanceof Error ? error.message : String(error),
  });
}

function maybeCleanup(): void {
  const now = Date.now();
  if (now - lastCleanup < CLEANUP_INTERVAL_MS) return;

  lastCleanup = now;
  for (const [key, attempt] of loginAttempts.entries()) {
    if (now - attempt.firstAttemptAt > LOCKOUT_DURATION_MS + ATTEMPT_WINDOW_MS) {
      loginAttempts.delete(key);
    }
  }
}

function checkLoginAllowedMemory(key: string): {
  allowed: boolean;
  remainingAttempts: number;
  lockedUntil: Date | null;
  message: string;
  source: "fallback";
} {
  maybeCleanup();
  const attempt = loginAttempts.get(key);
  const now = Date.now();

  if (!attempt) {
    return {
      allowed: true,
      remainingAttempts: MAX_LOGIN_ATTEMPTS,
      lockedUntil: null,
      message: "OK",
      source: "fallback",
    };
  }

  if (attempt.lockedUntil && now < attempt.lockedUntil) {
    const remainingMs = attempt.lockedUntil - now;
    const remainingMin = Math.ceil(remainingMs / 60_000);
    return {
      allowed: false,
      remainingAttempts: 0,
      lockedUntil: new Date(attempt.lockedUntil),
      message: `Account locked. Try again in ${remainingMin} minute${remainingMin > 1 ? "s" : ""}.`,
      source: "fallback",
    };
  }

  if (attempt.lockedUntil && now >= attempt.lockedUntil) {
    loginAttempts.delete(key);
    return {
      allowed: true,
      remainingAttempts: MAX_LOGIN_ATTEMPTS,
      lockedUntil: null,
      message: "OK",
      source: "fallback",
    };
  }

  if (now - attempt.firstAttemptAt > ATTEMPT_WINDOW_MS) {
    loginAttempts.delete(key);
    return {
      allowed: true,
      remainingAttempts: MAX_LOGIN_ATTEMPTS,
      lockedUntil: null,
      message: "OK",
      source: "fallback",
    };
  }

  const remaining = MAX_LOGIN_ATTEMPTS - attempt.count;
  return {
    allowed: remaining > 0,
    remainingAttempts: Math.max(0, remaining),
    lockedUntil: null,
    message: remaining > 0 ? "OK" : "Too many attempts",
    source: "fallback",
  };
}

function recordFailedLoginMemory(key: string): {
  locked: boolean;
  remainingAttempts: number;
  lockedUntil: Date | null;
  source: "fallback";
} {
  maybeCleanup();
  const now = Date.now();
  const attempt = loginAttempts.get(key);

  if (!attempt || now - attempt.firstAttemptAt > ATTEMPT_WINDOW_MS) {
    loginAttempts.set(key, {
      count: 1,
      firstAttemptAt: now,
      lockedUntil: null,
    });
    return {
      locked: false,
      remainingAttempts: MAX_LOGIN_ATTEMPTS - 1,
      lockedUntil: null,
      source: "fallback",
    };
  }

  attempt.count++;

  if (attempt.count >= MAX_LOGIN_ATTEMPTS) {
    attempt.lockedUntil = now + LOCKOUT_DURATION_MS;
    return {
      locked: true,
      remainingAttempts: 0,
      lockedUntil: new Date(attempt.lockedUntil),
      source: "fallback",
    };
  }

  return {
    locked: false,
    remainingAttempts: MAX_LOGIN_ATTEMPTS - attempt.count,
    lockedUntil: null,
    source: "fallback",
  };
}

type BucketRow = {
  count: number;
  windowExpiresAt: Date;
};

/**
 * Check if login is allowed for this identifier (PostgreSQL durable, memory fallback).
 */
export async function checkLoginAllowed(identifier: string): Promise<{
  allowed: boolean;
  remainingAttempts: number;
  lockedUntil: Date | null;
  message: string;
  source: "postgres" | "fallback";
}> {
  const key = loginBucketKey(identifier);

  try {
    const rows = await prisma.$queryRaw<BucketRow[]>(
      Prisma.sql`
        SELECT "count", "windowExpiresAt"
        FROM "RateLimitBucket"
        WHERE "key" = ${key} AND "windowExpiresAt" > NOW()
        LIMIT 1
      `,
    );

    const row = rows?.[0];
    if (!row) {
      return {
        allowed: true,
        remainingAttempts: MAX_LOGIN_ATTEMPTS,
        lockedUntil: null,
        message: "OK",
        source: "postgres",
      };
    }

    const count = Number(row.count);
    const expiresAt = new Date(row.windowExpiresAt);
    if (count >= MAX_LOGIN_ATTEMPTS) {
      const remainingMs = Math.max(1, expiresAt.getTime() - Date.now());
      const remainingMin = Math.ceil(remainingMs / 60_000);
      return {
        allowed: false,
        remainingAttempts: 0,
        lockedUntil: expiresAt,
        message: `Account locked. Try again in ${remainingMin} minute${remainingMin > 1 ? "s" : ""}.`,
        source: "postgres",
      };
    }

    return {
      allowed: true,
      remainingAttempts: Math.max(0, MAX_LOGIN_ATTEMPTS - count),
      lockedUntil: null,
      message: "OK",
      source: "postgres",
    };
  } catch (error) {
    warnFallbackOnce(error);
    return checkLoginAllowedMemory(normalizeLoginIdentifier(identifier));
  }
}

/**
 * Record a failed login attempt atomically in PostgreSQL RateLimitBucket.
 */
export async function recordFailedLogin(identifier: string): Promise<{
  locked: boolean;
  remainingAttempts: number;
  lockedUntil: Date | null;
  source: "postgres" | "fallback";
}> {
  const key = loginBucketKey(identifier);

  try {
    const rows = await prisma.$queryRaw<BucketRow[]>(
      Prisma.sql`
        INSERT INTO "RateLimitBucket" ("key", "count", "windowExpiresAt", "updatedAt")
        VALUES (${key}, 1, NOW() + (${ATTEMPT_WINDOW_MS} * INTERVAL '1 millisecond'), NOW())
        ON CONFLICT ("key") DO UPDATE
        SET
          "count" = CASE
            WHEN "RateLimitBucket"."windowExpiresAt" <= NOW() THEN 1
            ELSE "RateLimitBucket"."count" + 1
          END,
          "windowExpiresAt" = CASE
            WHEN "RateLimitBucket"."windowExpiresAt" <= NOW()
              THEN NOW() + (${ATTEMPT_WINDOW_MS} * INTERVAL '1 millisecond')
            WHEN "RateLimitBucket"."count" + 1 >= ${MAX_LOGIN_ATTEMPTS}
              THEN GREATEST(
                "RateLimitBucket"."windowExpiresAt",
                NOW() + (${LOCKOUT_DURATION_MS} * INTERVAL '1 millisecond')
              )
            ELSE "RateLimitBucket"."windowExpiresAt"
          END,
          "updatedAt" = NOW()
        RETURNING "count", "windowExpiresAt"
      `,
    );

    const row = rows?.[0];
    if (!row) {
      throw new Error("Empty result from login RateLimitBucket upsert");
    }

    const count = Number(row.count);
    const locked = count >= MAX_LOGIN_ATTEMPTS;
    return {
      locked,
      remainingAttempts: Math.max(0, MAX_LOGIN_ATTEMPTS - count),
      lockedUntil: locked ? new Date(row.windowExpiresAt) : null,
      source: "postgres",
    };
  } catch (error) {
    warnFallbackOnce(error);
    return recordFailedLoginMemory(normalizeLoginIdentifier(identifier));
  }
}

/**
 * Clear login attempts on successful login.
 */
export async function clearLoginAttempts(identifier: string): Promise<void> {
  const normalized = normalizeLoginIdentifier(identifier);
  loginAttempts.delete(normalized);
  const key = loginBucketKey(identifier);
  try {
    await prisma.$executeRaw(
      Prisma.sql`DELETE FROM "RateLimitBucket" WHERE "key" = ${key}`,
    );
  } catch (error) {
    warnFallbackOnce(error);
  }
}

/**
 * Session timeout configuration by role
 * Admins have SHORTER timeouts (high-value targets)
 */
export const SESSION_TIMEOUTS = {
  ADMIN: 60,      // 1 hour - highest security
  SUB_ADMIN: 120, // 2 hours
  STAFF: 240,     // 4 hours
  DEFAULT: 240,   // 4 hours fallback
} as const;

/**
 * Get session timeout in minutes for a role
 */
export function getSessionTimeoutMinutes(role: string): number {
  return SESSION_TIMEOUTS[role as keyof typeof SESSION_TIMEOUTS] || SESSION_TIMEOUTS.DEFAULT;
}

/**
 * Get JWT max age in seconds for a role
 */
export function getJwtMaxAgeSeconds(role: string): number {
  return getSessionTimeoutMinutes(role) * 60;
}
