import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Role } from "@prisma/client";
import type { NextRequest, NextResponse } from "next/server";
import { readEnvVar } from "@/lib/prisma-env";
import {
  resolveAuthSessionCookieName,
  shouldUseSecureAuthCookie,
} from "@/lib/security/auth-cookie";

export const OAUTH_ONBOARDING_COOKIE_NAME = "gymos_oauth_onboarding";
export const OAUTH_ONBOARDING_ISSUER = "gymos.auth";
export const OAUTH_ONBOARDING_AUDIENCE = "gymos.onboarding";
export const OAUTH_ONBOARDING_HANDOFF_PURPOSE = "oauth_onboarding_handoff";
export const OAUTH_ONBOARDING_COOKIE_PURPOSE = "oauth_onboarding_cookie";

const OAUTH_HANDOFF_TTL_SECONDS = 120;
const OAUTH_ONBOARDING_TTL_SECONDS = 15 * 60;
const CLOCK_SKEW_TOLERANCE_SECONDS = 30;
const TOKEN_VERSION = 1;
const MAX_TRACKED_NONCES = 2000;

/**
 * Process-local fast-path replay tracker only.
 * NOT relied upon for multi-instance durability — PostgreSQL `@unique`
 * constraints on `User.email` and `UserAuthProvider(provider, providerUserId)`
 * inside `prisma.$transaction` are the authoritative concurrency/replay guard.
 */
const consumedJtis = new Map<string, number>();

export type OAuthOnboardingTokenPurpose =
  | typeof OAUTH_ONBOARDING_HANDOFF_PURPOSE
  | typeof OAUTH_ONBOARDING_COOKIE_PURPOSE;

export type OAuthPendingOnboardingPayload = {
  v: 1;
  iss: typeof OAUTH_ONBOARDING_ISSUER;
  aud: typeof OAUTH_ONBOARDING_AUDIENCE;
  purpose: OAuthOnboardingTokenPurpose;
  provider: string;
  providerUserId: string;
  email: string;
  emailVerified: true;
  name: string;
  iat: number;
  exp: number;
  jti: string;
};

function getOnboardingSigningKey(): Buffer | null {
  const secret = readEnvVar("NEXTAUTH_SECRET")?.trim();
  if (!secret) return null;
  return createHmac("sha256", secret)
    .update("gymos:oauth-onboarding:v1")
    .digest();
}

function pruneExpiredConsumedNonces(nowSeconds: number) {
  for (const [jti, exp] of consumedJtis.entries()) {
    if (exp <= nowSeconds) {
      consumedJtis.delete(jti);
    }
  }
  while (consumedJtis.size > MAX_TRACKED_NONCES) {
    const oldest = consumedJtis.keys().next().value;
    if (!oldest) break;
    consumedJtis.delete(oldest);
  }
}

/**
 * Explicitly verifies upstream OAuth email ownership and fails closed for all providers.
 * Never treats missing `email_verified` as verified.
 */
export function isOAuthEmailVerified(
  provider: string,
  profile: Record<string, unknown> | undefined,
): boolean {
  if (!profile) return false;
  const normalized = provider.trim().toLowerCase();

  if (normalized === "google") {
    return profile.email_verified === true;
  }

  return profile.email_verified === true;
}

export function createOAuthOnboardingToken(input: {
  provider: string;
  providerUserId: string;
  email: string;
  name: string;
  purpose?: OAuthOnboardingTokenPurpose;
  ttlSeconds?: number;
}): string {
  const key = getOnboardingSigningKey();
  if (!key) {
    throw new Error("NEXTAUTH_SECRET is required to issue OAuth onboarding tokens");
  }

  const purpose = input.purpose ?? OAUTH_ONBOARDING_COOKIE_PURPOSE;
  const ttl =
    input.ttlSeconds ??
    (purpose === OAUTH_ONBOARDING_HANDOFF_PURPOSE
      ? OAUTH_HANDOFF_TTL_SECONDS
      : OAUTH_ONBOARDING_TTL_SECONDS);

  const now = Math.floor(Date.now() / 1000);
  const payload: OAuthPendingOnboardingPayload = {
    v: TOKEN_VERSION,
    iss: OAUTH_ONBOARDING_ISSUER,
    aud: OAUTH_ONBOARDING_AUDIENCE,
    purpose,
    provider: input.provider.trim().toLowerCase(),
    providerUserId: input.providerUserId.trim(),
    email: input.email.trim().toLowerCase(),
    emailVerified: true,
    name: input.name.replace(/\s+/g, " ").trim() || "Owner",
    iat: now,
    exp: now + ttl,
    jti: randomUUID(),
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const signature = createHmac("sha256", key)
    .update(encodedPayload)
    .digest("base64url");

  return `v1.${encodedPayload}.${signature}`;
}

export type VerifyOAuthOnboardingResult =
  | { ok: true; payload: OAuthPendingOnboardingPayload }
  | {
      ok: false;
      code:
        | "INVALID_TOKEN"
        | "EXPIRED_TOKEN"
        | "UNVERIFIED_EMAIL"
        | "WRONG_PURPOSE";
    };

export function verifyOAuthOnboardingToken(
  token: string,
  expectedPurpose: OAuthOnboardingTokenPurpose = OAUTH_ONBOARDING_COOKIE_PURPOSE,
): VerifyOAuthOnboardingResult {
  const key = getOnboardingSigningKey();
  if (!key || !token) {
    return { ok: false, code: "INVALID_TOKEN" };
  }

  const parts = token.trim().split(".");
  if (parts.length !== 3 || parts[0] !== "v1") {
    return { ok: false, code: "INVALID_TOKEN" };
  }

  const [, encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) {
    return { ok: false, code: "INVALID_TOKEN" };
  }

  const expectedSigDigest = createHmac("sha256", key)
    .update(encodedPayload)
    .digest();

  let providedSigDigest: Buffer;
  try {
    providedSigDigest = Buffer.from(providedSig, "base64url");
  } catch {
    return { ok: false, code: "INVALID_TOKEN" };
  }

  if (
    providedSigDigest.length !== expectedSigDigest.length ||
    !timingSafeEqual(providedSigDigest, expectedSigDigest)
  ) {
    return { ok: false, code: "INVALID_TOKEN" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
  } catch {
    return { ok: false, code: "INVALID_TOKEN" };
  }

  if (!parsed || typeof parsed !== "object") {
    return { ok: false, code: "INVALID_TOKEN" };
  }

  const p = parsed as Partial<OAuthPendingOnboardingPayload>;
  if (
    p.v !== TOKEN_VERSION ||
    p.iss !== OAUTH_ONBOARDING_ISSUER ||
    p.aud !== OAUTH_ONBOARDING_AUDIENCE ||
    typeof p.provider !== "string" ||
    !p.provider ||
    typeof p.providerUserId !== "string" ||
    !p.providerUserId ||
    typeof p.email !== "string" ||
    !p.email.includes("@") ||
    typeof p.name !== "string" ||
    typeof p.iat !== "number" ||
    !Number.isFinite(p.iat) ||
    typeof p.exp !== "number" ||
    !Number.isFinite(p.exp) ||
    p.exp <= p.iat ||
    typeof p.jti !== "string" ||
    !p.jti
  ) {
    return { ok: false, code: "INVALID_TOKEN" };
  }

  if (p.purpose !== expectedPurpose) {
    return { ok: false, code: "WRONG_PURPOSE" };
  }

  if (p.emailVerified !== true) {
    return { ok: false, code: "UNVERIFIED_EMAIL" };
  }

  const now = Math.floor(Date.now() / 1000);
  if (p.iat > now + CLOCK_SKEW_TOLERANCE_SECONDS) {
    return { ok: false, code: "INVALID_TOKEN" };
  }
  if (p.exp <= now) {
    return { ok: false, code: "EXPIRED_TOKEN" };
  }

  return {
    ok: true,
    payload: p as OAuthPendingOnboardingPayload,
  };
}

export function setOAuthOnboardingCookie(
  request: NextRequest,
  response: NextResponse,
  token: string,
): void {
  const secure = shouldUseSecureAuthCookie(request);
  response.cookies.set(OAUTH_ONBOARDING_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: OAUTH_ONBOARDING_TTL_SECONDS,
    secure,
  });
}

export function clearOAuthOnboardingCookie(
  request: NextRequest,
  response: NextResponse,
): void {
  const secure = shouldUseSecureAuthCookie(request);
  response.cookies.set(OAUTH_ONBOARDING_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    secure,
  });
}

export function isOnboardingTokenConsumed(jti: string): boolean {
  const now = Math.floor(Date.now() / 1000);
  pruneExpiredConsumedNonces(now);
  return consumedJtis.has(jti);
}

export function markOnboardingTokenConsumed(jti: string, exp: number): void {
  const now = Math.floor(Date.now() / 1000);
  pruneExpiredConsumedNonces(now);
  consumedJtis.set(jti, exp);
}

export function releaseOnboardingTokenNonce(jti: string): void {
  consumedJtis.delete(jti);
}

const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export async function issueOAuthSessionCookie(
  request: NextRequest,
  response: NextResponse,
  user: {
    id: string;
    email: string | null;
    name: string;
    role: Role;
    isActive: boolean;
    isSuperAdmin: boolean;
    mustChangePassword: boolean;
  },
): Promise<boolean> {
  const secret = readEnvVar("NEXTAUTH_SECRET")?.trim();
  if (!secret) return false;

  const useSecureCookies = shouldUseSecureAuthCookie(request);
  const cookieName = resolveAuthSessionCookieName(useSecureCookies);

  const { encode: encodeJwt } = await import("@auth/core/jwt");
  const now = Date.now();
  const encoded = await encodeJwt({
    secret,
    salt: cookieName,
    maxAge: SESSION_MAX_AGE_SECONDS,
    token: {
      sub: user.id,
      id: user.id,
      email: user.email ?? undefined,
      name: user.name,
      role: user.role,
      isActive: user.isActive,
      isSuperAdmin: user.isSuperAdmin,
      mustChangePassword: user.mustChangePassword,
      isActiveCheckedAt: now,
      rememberMe: true,
    },
  });

  if (!encoded) {
    return false;
  }

  response.cookies.set(cookieName, encoded, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
    secure: useSecureCookies,
  });

  return true;
}
