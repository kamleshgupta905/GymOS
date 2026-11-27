import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ApiErrors, errorResponse } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/security/parse-json-body";
import { isPublicSignupEnabled } from "@/lib/security/feature-gates";
import {
  resolveTurnstileExpectedHostnames,
  verifyTurnstileToken,
} from "@/lib/security/turnstile";
import { validateExplicitGymSlug } from "@/lib/tenancy/slug-validation";
import {
  normalizeAuthEmail,
  OwnerProvisioningError,
  provisionOwnerAccountWithWorkspace,
} from "@/lib/auth/provision-owner";

const FORBIDDEN_SIGNUP_FIELDS = [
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
  "turnstileVerified",
] as const;

export const signupSchema = z
  .object({
    email: z.string().trim().email("Invalid email address").max(254),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .max(128, "Password must be 128 characters or fewer"),
    name: z
      .string()
      .trim()
      .min(1, "Name is required")
      .max(100)
      .transform((v) => v.replace(/\s+/g, " ").trim()),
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
    turnstileToken: z
      .string()
      .trim()
      .min(1, "Security verification is required")
      .max(4096, "Security verification token is too long"),
    acceptedTerms: z.literal(true, {
      error: "You must accept the Terms of Service and Privacy Policy",
    }),
  })
  .strict()
  .superRefine((obj, ctx) => {
    for (const key of FORBIDDEN_SIGNUP_FIELDS) {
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

export async function signupHandler(request: NextRequest) {
  if (!isPublicSignupEnabled()) {
    return ApiErrors.forbidden(
      "Public signup is disabled until security verification is complete",
    );
  }

  const parsed = await parseJsonBody(request, signupSchema);
  if (!parsed.ok) return parsed.response;

  const expectedHostnames = resolveTurnstileExpectedHostnames({
    forwardedHost: request.headers.get("x-forwarded-host"),
    requestHost: request.headers.get("host"),
  });

  const turnstile = await verifyTurnstileToken({
    token: parsed.data.turnstileToken,
    remoteIp: getClientIp(request),
    expectedHostname: expectedHostnames.length > 0 ? expectedHostnames : undefined,
    expectedAction: "signup",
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
    return ApiErrors.forbidden(
      "Security verification failed. Please refresh the challenge and try again.",
    );
  }

  const email = normalizeAuthEmail(parsed.data.email);

  const existing = await prisma.user.findFirst({
    where: {
      OR: [{ email }, { contactNumber: `e:${email}` }],
    },
    select: { id: true },
  });

  if (existing) {
    return ApiErrors.validationError("An account with this email already exists");
  }

  try {
    const workspace = await provisionOwnerAccountWithWorkspace({
      email,
      name: parsed.data.name,
      password: parsed.data.password,
      gymName: parsed.data.gymName,
      slug: parsed.data.slug,
      acceptedTerms: parsed.data.acceptedTerms,
    });

    return NextResponse.json(
      {
        success: true,
        userId: workspace.user.id,
        accountId: workspace.account.id,
        gymId: workspace.gym.id,
        slug: workspace.gym.slug,
        trialExpiresAt: workspace.account.trialExpiresAt?.toISOString() ?? null,
        message: "Account created. You can sign in now.",
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof OwnerProvisioningError) {
      if (err.code === "EMAIL_TAKEN") {
        return ApiErrors.validationError(err.message);
      }
      if (err.code === "SLUG_TAKEN") {
        return ApiErrors.conflict(err.message);
      }
      if (
        err.code === "INVALID_GYM_NAME" ||
        err.code === "INVALID_SLUG" ||
        err.code === "RESERVED_SLUG"
      ) {
        return ApiErrors.validationError(err.message);
      }
      return errorResponse(
        "Workspace provisioning is temporarily unavailable",
        "INTERNAL_ERROR",
        503,
      );
    }
    throw err;
  }
}
