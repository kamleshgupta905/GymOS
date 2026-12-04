import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { readEnvVar } from "@/lib/prisma-env";
import { ApiErrors, errorResponse } from "@/lib/api-response";
import { withRateLimit } from "@/lib/middleware/rate-limit";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { isPublicSignupEnabled } from "@/lib/security/feature-gates";
import { shouldUseSecureAuthCookie } from "@/lib/security/auth-cookie";
import {
  getTurnstileSecretKey,
  resolveTurnstileExpectedHostnames,
  verifyTurnstileToken,
} from "@/lib/security/turnstile";
import { GYM_COOKIE_NAME } from "@/lib/gym-constants";
import { ACCOUNT_COOKIE_NAME } from "@/lib/account-constants";
import { buildCanonicalGymPath } from "@/lib/tenancy/tenant-router";
import { validateExplicitGymSlug } from "@/lib/tenancy/slug-validation";
import {
  OwnerProvisioningError,
  provisionOwnerAccountWithWorkspace,
} from "@/lib/auth/provision-owner";
import {
  clearOAuthOnboardingCookie,
  createOAuthOnboardingToken,
  isOnboardingTokenConsumed,
  issueOAuthSessionCookie,
  markOnboardingTokenConsumed,
  OAUTH_ONBOARDING_COOKIE_NAME,
  OAUTH_ONBOARDING_COOKIE_PURPOSE,
  OAUTH_ONBOARDING_HANDOFF_PURPOSE,
  releaseOnboardingTokenNonce,
  setOAuthOnboardingCookie,
  verifyOAuthOnboardingToken,
} from "@/lib/auth/oauth-onboarding";
import { TRIAL_PRO_48H_SLUG } from "../../../../prisma/seed-gymos";

const FORBIDDEN_ONBOARDING_FIELDS = [
  "accountId",
  "gymId",
  "userId",
  "role",
  "isSuperAdmin",
  "planId",
  "plan",
  "price",
  "priceInr",
  "status",
  "trialExpiresAt",
  "trialStartedAt",
  "trialDays",
  "billingCycleDays",
  "email",
  "provider",
  "providerUserId",
  "emailVerified",
] as const;

export const oauthOnboardingSchema = z
  .object({
    gymName: z
      .string()
      .trim()
      .min(2, "Gym name must be at least 2 characters")
      .max(80, "Gym name must be 80 characters or fewer")
      .transform((v) => v.replace(/\s+/g, " ").trim()),
    slug: z
      .string()
      .optional()
      .transform((v) => {
        if (typeof v !== "string") return undefined;
        const trimmed = v.trim();
        return trimmed.length === 0 ? undefined : trimmed.toLowerCase();
      })
      .superRefine((val, ctx) => {
        if (val === undefined) return;
        const check = validateExplicitGymSlug(val);
        if (!check.ok) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: check.message,
          });
        }
      }),
    turnstileToken: z.string().trim().max(4096).optional(),
    acceptedTerms: z.literal(true, {
      error: "You must accept the Terms of Service and Privacy Policy",
    }),
  })
  .strict()
  .superRefine((obj, ctx) => {
    for (const key of FORBIDDEN_ONBOARDING_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Field "${key}" is not allowed`,
        });
      }
    }
  });

function getClientIp(request: NextRequest): string | null {
  const cfIp = request.headers.get("cf-connecting-ip");
  if (cfIp?.trim()) return cfIp.trim();

  const xForwardedFor = request.headers.get("x-forwarded-for");
  if (xForwardedFor) {
    const first = xForwardedFor.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = request.headers.get("x-real-ip");
  return realIp?.trim() || null;
}

type TurnstileReadiness =
  | { ok: true; required: boolean }
  | { ok: false; error: string };

function evaluateTurnstileReadiness(): TurnstileReadiness {
  const isProd = process.env.NODE_ENV === "production";
  const hasSecret = Boolean(getTurnstileSecretKey());
  const hasSiteKey = Boolean(
    readEnvVar("NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY")?.trim(),
  );

  if (isProd && !hasSecret) {
    return {
      ok: false,
      error: "Security verification service is unavailable. Please try again shortly.",
    };
  }

  if (hasSecret !== hasSiteKey) {
    return {
      ok: false,
      error: "Turnstile security verification is misconfigured. Please contact support.",
    };
  }

  return {
    ok: true,
    required: isProd || (hasSecret && hasSiteKey),
  };
}

function isSameOriginMutation(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const host =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host")?.trim();
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Exchanges the short-lived OAuth handoff token from Auth.js signIn callback
 * into an HttpOnly cookie and redirects cleanly to `/onboarding` without keeping
 * the onboarding bearer token in URL history or logs.
 */
export async function getOAuthOnboardingHandoffHandler(request: NextRequest) {
  const rl = withRateLimit(request, "moderate");
  if (rl) return rl;

  if (!isPublicSignupEnabled()) {
    return NextResponse.redirect(new URL("/login?error=SIGNUP_DISABLED", request.url));
  }

  const code = request.nextUrl.searchParams.get("code")?.trim() ?? "";
  if (!code) {
    return NextResponse.redirect(
      new URL("/onboarding?error=missing_session", request.url),
    );
  }

  const verified = verifyOAuthOnboardingToken(
    code,
    OAUTH_ONBOARDING_HANDOFF_PURPOSE,
  );
  if (!verified.ok) {
    return NextResponse.redirect(
      new URL("/onboarding?error=invalid_session", request.url),
    );
  }

  const { payload } = verified;
  if (payload.provider.toLowerCase() !== "google") {
    return NextResponse.redirect(new URL("/login?error=OAuthProviderDisabled", request.url));
  }
  if (isOnboardingTokenConsumed(payload.jti)) {
    return NextResponse.redirect(
      new URL("/onboarding?error=already_used", request.url),
    );
  }

  markOnboardingTokenConsumed(payload.jti, payload.exp);

  const sessionToken = createOAuthOnboardingToken({
    provider: payload.provider,
    providerUserId: payload.providerUserId,
    email: payload.email,
    name: payload.name,
    purpose: OAUTH_ONBOARDING_COOKIE_PURPOSE,
  });

  const response = NextResponse.redirect(new URL("/onboarding", request.url));
  setOAuthOnboardingCookie(request, response, sessionToken);
  return response;
}

export async function getOAuthOnboardingPreviewHandler(request: NextRequest) {
  const rl = withRateLimit(request, "moderate");
  if (rl) return rl;

  if (!isPublicSignupEnabled()) {
    return ApiErrors.forbidden(
      "Public signup is disabled until security verification is complete",
    );
  }

  const readiness = evaluateTurnstileReadiness();
  if (!readiness.ok) {
    return errorResponse(readiness.error, "INTERNAL_ERROR", 503);
  }

  const cookieToken =
    request.cookies.get(OAUTH_ONBOARDING_COOKIE_NAME)?.value?.trim() ?? "";
  if (!cookieToken) {
    return errorResponse(
      "Missing onboarding session. Please sign in with Google again.",
      "UNAUTHORIZED",
      401,
    );
  }

  const verified = verifyOAuthOnboardingToken(
    cookieToken,
    OAUTH_ONBOARDING_COOKIE_PURPOSE,
  );
  if (!verified.ok) {
    const message =
      verified.code === "EXPIRED_TOKEN"
        ? "Your onboarding session has expired. Please sign in with Google again."
        : "Invalid or tampered onboarding session. Please sign in again.";
    const res = errorResponse(message, "UNAUTHORIZED", 401);
    clearOAuthOnboardingCookie(request, res);
    return res;
  }

  const { payload } = verified;
  if (payload.provider.toLowerCase() !== "google") {
    const res = ApiErrors.forbidden(
      "GitHub signup is disabled. Please continue with Google or email signup.",
    );
    clearOAuthOnboardingCookie(request, res);
    return res;
  }
  if (isOnboardingTokenConsumed(payload.jti)) {
    const res = ApiErrors.conflict(
      "This onboarding session has already been completed. Please sign in to your workspace.",
    );
    clearOAuthOnboardingCookie(request, res);
    return res;
  }

  const [existingProvider, existingUser] = await Promise.all([
    prisma.userAuthProvider.findUnique({
      where: {
        provider_providerUserId: {
          provider: payload.provider,
          providerUserId: payload.providerUserId,
        },
      },
      select: { id: true },
    }),
    prisma.user.findUnique({
      where: { email: payload.email },
      select: { id: true },
    }),
  ]);

  if (existingProvider || existingUser) {
    const res = ApiErrors.conflict(
      "An account for this Google profile already exists. Please sign in instead.",
    );
    clearOAuthOnboardingCookie(request, res);
    return res;
  }

  return NextResponse.json({
    ok: true,
    provider: payload.provider,
    email: payload.email,
    name: payload.name,
    turnstileRequired: readiness.required,
  });
}

export async function postOAuthOnboardingHandler(request: NextRequest) {
  const rl = withRateLimit(request, "strict");
  if (rl) return rl;

  if (!isSameOriginMutation(request)) {
    return ApiErrors.forbidden("Cross-origin onboarding requests are not allowed");
  }

  if (!isPublicSignupEnabled()) {
    return ApiErrors.forbidden(
      "Public signup is disabled until security verification is complete",
    );
  }

  const readiness = evaluateTurnstileReadiness();
  if (!readiness.ok) {
    return errorResponse(readiness.error, "INTERNAL_ERROR", 503);
  }

  const parsed = await parseJsonBody(request, oauthOnboardingSchema);
  if (!parsed.ok) return parsed.response;

  const cookieToken =
    request.cookies.get(OAUTH_ONBOARDING_COOKIE_NAME)?.value?.trim() ?? "";
  if (!cookieToken) {
    return errorResponse(
      "Missing onboarding session. Please sign in with Google again.",
      "UNAUTHORIZED",
      401,
    );
  }

  const verified = verifyOAuthOnboardingToken(
    cookieToken,
    OAUTH_ONBOARDING_COOKIE_PURPOSE,
  );
  if (!verified.ok) {
    const message =
      verified.code === "EXPIRED_TOKEN"
        ? "Your onboarding session has expired. Please sign in with Google again."
        : "Invalid onboarding session. Please restart Google sign-in.";
    const res = errorResponse(message, "UNAUTHORIZED", 401);
    clearOAuthOnboardingCookie(request, res);
    return res;
  }

  const { payload } = verified;

  if (payload.provider.toLowerCase() !== "google") {
    const res = ApiErrors.forbidden(
      "GitHub signup is disabled. Please continue with Google or email signup.",
    );
    clearOAuthOnboardingCookie(request, res);
    return res;
  }

  if (readiness.required || Boolean(parsed.data.turnstileToken)) {
    const expectedHostnames = resolveTurnstileExpectedHostnames({
      forwardedHost: request.headers.get("x-forwarded-host"),
      requestHost: request.headers.get("host"),
    });

    const turnstile = await verifyTurnstileToken({
      token: parsed.data.turnstileToken,
      remoteIp: getClientIp(request),
      expectedHostname:
        expectedHostnames.length > 0 ? expectedHostnames : undefined,
      expectedAction: "onboarding",
    });

    if (!turnstile.ok) {
      if (
        turnstile.code === "MISSING_SECRET" ||
        turnstile.code === "REPLAY_STORE_UNAVAILABLE" ||
        turnstile.code === "TIMEOUT" ||
        turnstile.code === "UPSTREAM_ERROR"
      ) {
        return errorResponse(
          "Security verification service is unavailable. Please try again shortly.",
          "INTERNAL_ERROR",
          503,
        );
      }
      if (turnstile.code === "MISSING_TOKEN") {
        return ApiErrors.validationError("Security verification is required");
      }
      return ApiErrors.forbidden(
        "Security verification failed. Please refresh the challenge and try again.",
      );
    }
  }

  if (isOnboardingTokenConsumed(payload.jti)) {
    const res = ApiErrors.conflict(
      "This onboarding session has already been completed. Please sign in instead.",
    );
    clearOAuthOnboardingCookie(request, res);
    return res;
  }

  const [existingProvider, existingUser] = await Promise.all([
    prisma.userAuthProvider.findUnique({
      where: {
        provider_providerUserId: {
          provider: payload.provider,
          providerUserId: payload.providerUserId,
        },
      },
      select: { id: true },
    }),
    prisma.user.findUnique({
      where: { email: payload.email },
      select: { id: true },
    }),
  ]);

  if (existingProvider || existingUser) {
    const res = ApiErrors.conflict(
      "An account for this email is already registered. Please sign in instead.",
    );
    clearOAuthOnboardingCookie(request, res);
    return res;
  }

  markOnboardingTokenConsumed(payload.jti, payload.exp);

  try {
    const workspace = await provisionOwnerAccountWithWorkspace({
      email: payload.email,
      name: payload.name,
      gymName: parsed.data.gymName,
      slug: parsed.data.slug,
      acceptedTerms: parsed.data.acceptedTerms,
      oauthProvider: {
        provider: payload.provider,
        providerUserId: payload.providerUserId,
      },
    });

    const slug = workspace.gym.slug!;
    const redirectTo = buildCanonicalGymPath(slug);

    const response = NextResponse.json(
      {
        ok: true,
        redirectTo,
        gym: {
          id: workspace.gym.id,
          name: workspace.gym.name,
          slug,
        },
        trial: {
          planSlug: TRIAL_PRO_48H_SLUG,
          status: workspace.subscription.status,
          startedAt: workspace.subscription.currentPeriodStart,
          expiresAt: workspace.subscription.currentPeriodEnd,
        },
      },
      { status: 201 },
    );

    let sessionIssued = false;
    try {
      sessionIssued = await issueOAuthSessionCookie(request, response, workspace.user);
    } catch {
      sessionIssued = false;
    }

    if (!sessionIssued) {
      const recovery = NextResponse.json(
        {
          ok: false,
          code: "SESSION_ISSUE_FAILED",
          provisioned: true,
          redirectTo: "/login?notice=workspace-created",
          error:
            "Your gym workspace was created, but automatic sign-in failed. Please sign in with Google to continue.",
        },
        { status: 503 },
      );
      clearOAuthOnboardingCookie(request, recovery);
      return recovery;
    }

    const isSecure = shouldUseSecureAuthCookie(request);
    const contextCookieOpts = {
      path: "/",
      httpOnly: true,
      sameSite: "lax" as const,
      maxAge: 60 * 60 * 24 * 365,
      secure: isSecure,
    };

    clearOAuthOnboardingCookie(request, response);
    response.cookies.set(GYM_COOKIE_NAME, workspace.gym.id, contextCookieOpts);
    response.cookies.set(
      ACCOUNT_COOKIE_NAME,
      workspace.account.id,
      contextCookieOpts,
    );

    return response;
  } catch (error) {
    if (error instanceof OwnerProvisioningError) {
      if (
        error.code === "INVALID_GYM_NAME" ||
        error.code === "INVALID_SLUG" ||
        error.code === "RESERVED_SLUG"
      ) {
        releaseOnboardingTokenNonce(payload.jti);
        return ApiErrors.validationError(error.message);
      }
      if (error.code === "SLUG_TAKEN") {
        releaseOnboardingTokenNonce(payload.jti);
        return ApiErrors.conflict(error.message);
      }
      if (
        error.code === "EMAIL_TAKEN" ||
        error.code === "OAUTH_ALREADY_LINKED"
      ) {
        const res = ApiErrors.conflict(
          "An account for this Google profile already exists. Please sign in instead.",
        );
        clearOAuthOnboardingCookie(request, res);
        return res;
      }
      if (
        error.code === "TRIAL_PLAN_MISSING" ||
        error.code === "SERVER_CLOCK_UNAVAILABLE"
      ) {
        releaseOnboardingTokenNonce(payload.jti);
        return errorResponse(
          "Workspace provisioning is temporarily unavailable",
          "INTERNAL_ERROR",
          503,
        );
      }
    }

    releaseOnboardingTokenNonce(payload.jti);
    throw error;
  }
}
