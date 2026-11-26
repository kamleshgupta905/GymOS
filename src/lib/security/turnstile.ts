/**
 * Cloudflare Turnstile server-side token verification & durable PG single-use guard.
 *
 * Security invariants:
 * - Cloudflare Siteverify (`/turnstile/v0/siteverify`) is the authoritative token verifier
 *   (and natively rejects duplicate Siteverify submissions with `timeout-or-duplicate`).
 * - Uses only server-side TURNSTILE_SECRET_KEY (or legacy CLOUDFLARE_TURNSTILE_SECRET_KEY alias).
 * - Never falls back to NEXT_PUBLIC_* keys.
 * - Never logs raw secret keys or raw Turnstile tokens.
 * - When `enforceSingleUse` is enabled (default), uses durable PostgreSQL `"RateLimitBucket"`
 *   atomic upserts to block concurrent or cross-instance token reuse before hitting Siteverify,
 *   and fails closed (`REPLAY_STORE_UNAVAILABLE`) if durable replay storage is unavailable
 *   (never silently falling back to process-local memory).
 */
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { readEnvVar } from "@/lib/prisma-env";
import { createLogger } from "@/lib/logger";

const logger = createLogger("turnstile");

export const TURNSTILE_SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const DEFAULT_TURNSTILE_TIMEOUT_MS = 5_000;
const MAX_TOKEN_LENGTH = 4096;

export type TurnstileVerificationCode =
  | "OK"
  | "MISSING_TOKEN"
  | "MISSING_SECRET"
  | "REPLAYED_TOKEN"
  | "REPLAY_STORE_UNAVAILABLE"
  | "VERIFICATION_FAILED"
  | "HOSTNAME_MISMATCH"
  | "ACTION_MISMATCH"
  | "TIMEOUT"
  | "UPSTREAM_ERROR";

export type TurnstileVerificationResult = {
  ok: boolean;
  code: TurnstileVerificationCode;
  errorCodes?: string[];
  hostname?: string;
  action?: string;
  challengeTs?: string;
};

export type VerifyTurnstileOptions = {
  token: string | null | undefined;
  remoteIp?: string | null;
  expectedHostname?: string | readonly string[] | null;
  expectedAction?: string | null;
  timeoutMs?: number;
  enforceSingleUse?: boolean;
  fetchImpl?: typeof fetch;
  consumeReplayDigest?: (digestHex: string) => Promise<"FIRST_USE" | "REPLAYED" | "UNAVAILABLE">;
};

type SiteverifyPayload = {
  success?: unknown;
  hostname?: unknown;
  action?: unknown;
  challenge_ts?: unknown;
  "error-codes"?: unknown;
};

type ReplayRow = {
  count: number;
};

export function getTurnstileSecretKey(): string | undefined {
  return (
    readEnvVar("TURNSTILE_SECRET_KEY") ??
    readEnvVar("CLOUDFLARE_TURNSTILE_SECRET_KEY")
  );
}

export function normalizeHostname(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;

  if (trimmed.includes("://")) {
    try {
      return new URL(trimmed).hostname.toLowerCase() || null;
    } catch {
      return null;
    }
  }

  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    if (end > 1) {
      return trimmed.slice(1, end).toLowerCase();
    }
  }

  const hostOnly = trimmed.split(",")[0]?.trim().split(":")[0]?.trim();
  return hostOnly || null;
}

export function resolveTurnstileExpectedHostnames(params: {
  requestHost?: string | null;
  forwardedHost?: string | null;
  nextAuthUrl?: string | null;
  configuredAllowlist?: string | null;
}): string[] {
  const candidates = new Set<string>();

  const configured =
    params.configuredAllowlist ?? readEnvVar("TURNSTILE_ALLOWED_HOSTNAMES");
  if (configured) {
    for (const entry of configured.split(",")) {
      const normalized = normalizeHostname(entry);
      if (normalized) candidates.add(normalized);
    }
  }

  const nextAuthHost = normalizeHostname(
    params.nextAuthUrl ?? readEnvVar("NEXTAUTH_URL"),
  );
  if (nextAuthHost) candidates.add(nextAuthHost);

  const reqHost = normalizeHostname(params.forwardedHost ?? params.requestHost);
  if (reqHost) candidates.add(reqHost);

  return [...candidates];
}

function hashTurnstileToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

async function consumeTokenDigestDefault(
  digestHex: string,
): Promise<"FIRST_USE" | "REPLAYED" | "UNAVAILABLE"> {
  const bucketKey = `turnstile:used:${digestHex}`;

  try {
    const rows = await prisma.$queryRaw<ReplayRow[]>(
      Prisma.sql`
        INSERT INTO "RateLimitBucket" ("key", "count", "windowExpiresAt", "updatedAt")
        VALUES (${bucketKey}, 1, NOW() + INTERVAL '10 minutes', NOW())
        ON CONFLICT ("key") DO UPDATE
        SET
          "count" = CASE
            WHEN "RateLimitBucket"."windowExpiresAt" <= NOW() THEN 1
            ELSE "RateLimitBucket"."count" + 1
          END,
          "windowExpiresAt" = CASE
            WHEN "RateLimitBucket"."windowExpiresAt" <= NOW()
              THEN NOW() + INTERVAL '10 minutes'
            ELSE "RateLimitBucket"."windowExpiresAt"
          END,
          "updatedAt" = NOW()
        RETURNING "count"
      `,
    );

    const row = rows?.[0];
    if (!row || !Number.isFinite(Number(row.count))) {
      return "UNAVAILABLE";
    }
    return Number(row.count) === 1 ? "FIRST_USE" : "REPLAYED";
  } catch (err) {
    logger.error(
      "Turnstile durable replay storage unavailable; failing closed",
      err instanceof Error ? err : undefined,
      { code: "REPLAY_STORE_UNAVAILABLE" },
    );
    return "UNAVAILABLE";
  }
}

function matchesExpectedHostname(
  actualHostname: string | undefined,
  expected: string | readonly string[] | null | undefined,
): boolean {
  if (!expected) return true;
  const list = (Array.isArray(expected) ? expected : [expected])
    .map((item) => normalizeHostname(item))
    .filter((item): item is string => Boolean(item));

  if (list.length === 0) return true;
  const actual = normalizeHostname(actualHostname);
  if (!actual) return false;
  return list.includes(actual);
}

export async function verifyTurnstileToken(
  options: VerifyTurnstileOptions,
): Promise<TurnstileVerificationResult> {
  const token = typeof options.token === "string" ? options.token.trim() : "";
  if (!token || token.length > MAX_TOKEN_LENGTH) {
    logger.warn("Turnstile rejected request due to missing or malformed token", {
      code: "MISSING_TOKEN",
    });
    return { ok: false, code: "MISSING_TOKEN" };
  }

  const secretKey = getTurnstileSecretKey();
  if (!secretKey) {
    logger.error("Turnstile server secret key is missing; failing closed", undefined, {
      code: "MISSING_SECRET",
    });
    return { ok: false, code: "MISSING_SECRET" };
  }

  if (options.enforceSingleUse !== false) {
    const digest = hashTurnstileToken(token);
    const consumeFn = options.consumeReplayDigest ?? consumeTokenDigestDefault;
    const status = await consumeFn(digest);
    if (status === "REPLAYED") {
      logger.warn("Turnstile rejected replayed token digest", {
        code: "REPLAYED_TOKEN",
      });
      return { ok: false, code: "REPLAYED_TOKEN" };
    }
    if (status === "UNAVAILABLE") {
      return { ok: false, code: "REPLAY_STORE_UNAVAILABLE" };
    }
  }

  const timeoutMs =
    typeof options.timeoutMs === "number" && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_TURNSTILE_TIMEOUT_MS;
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

  const form = new URLSearchParams();
  form.set("secret", secretKey);
  form.set("response", token);
  form.set("idempotency_key", randomUUID());
  const remoteIp = options.remoteIp?.trim();
  if (remoteIp) {
    form.set("remoteip", remoteIp);
  }

  const fetchImpl = options.fetchImpl ?? fetch;

  try {
    const response = await fetchImpl(TURNSTILE_SITEVERIFY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
      signal: controller.signal,
    });

    if (!response.ok) {
      logger.warn("Turnstile Siteverify returned non-OK HTTP status", {
        code: "UPSTREAM_ERROR",
        status: response.status,
      });
      return { ok: false, code: "UPSTREAM_ERROR" };
    }

    const payload = (await response.json().catch(() => null)) as SiteverifyPayload | null;
    if (!payload || typeof payload !== "object") {
      logger.warn("Turnstile Siteverify returned malformed payload", {
        code: "UPSTREAM_ERROR",
      });
      return { ok: false, code: "UPSTREAM_ERROR" };
    }

    const errorCodes = Array.isArray(payload["error-codes"])
      ? payload["error-codes"].filter((c): c is string => typeof c === "string")
      : undefined;
    const hostname = typeof payload.hostname === "string" ? payload.hostname : undefined;
    const action = typeof payload.action === "string" ? payload.action : undefined;
    const challengeTs =
      typeof payload.challenge_ts === "string" ? payload.challenge_ts : undefined;

    if (payload.success !== true) {
      logger.warn("Turnstile verification rejected", {
        code: "VERIFICATION_FAILED",
        errorCodes,
      });
      return {
        ok: false,
        code: "VERIFICATION_FAILED",
        errorCodes,
        hostname,
        action,
        challengeTs,
      };
    }

    if (!matchesExpectedHostname(hostname, options.expectedHostname)) {
      logger.warn("Turnstile hostname mismatch", {
        code: "HOSTNAME_MISMATCH",
        hostname,
      });
      return {
        ok: false,
        code: "HOSTNAME_MISMATCH",
        hostname,
        action,
        challengeTs,
      };
    }

    const expectedAction = options.expectedAction?.trim();
    if (expectedAction && action !== expectedAction) {
      logger.warn("Turnstile action mismatch", {
        code: "ACTION_MISMATCH",
        action,
      });
      return {
        ok: false,
        code: "ACTION_MISMATCH",
        hostname,
        action,
        challengeTs,
      };
    }

    return {
      ok: true,
      code: "OK",
      hostname,
      action,
      challengeTs,
    };
  } catch (err) {
    const isAbort =
      err instanceof Error &&
      (err.name === "AbortError" || err.name === "TimeoutError");
    const code: TurnstileVerificationCode = isAbort ? "TIMEOUT" : "UPSTREAM_ERROR";
    logger.warn("Turnstile verification request failed", {
      code,
      reason: err instanceof Error ? err.name : "UnknownError",
    });
    return { ok: false, code };
  } finally {
    clearTimeout(timeoutHandle);
  }
}
