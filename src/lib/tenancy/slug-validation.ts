
export const MIN_GYM_SLUG_LENGTH = 3;
export const MAX_GYM_SLUG_LENGTH = 50;
export const GYM_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Reserved workspace slugs that must never collide with platform routes or app paths.
 */
export const RESERVED_GYM_SLUGS: ReadonlySet<string> = new Set([
  // Required Phase D reserved routes
  "api",
  "dashboard",
  "login",
  "signup",
  "register",
  "demo",
  "super-admin",
  "settings",
  "book",
  "member",
  "members",
  "g",
  "gym",
  "onboarding",
  "payments",
  "bookings",
  "assets",
  // Existing Next.js App Router top-level folders & common system prefixes
  "admin",
  "app",
  "auth",
  "billing",
  "change-password",
  "forgot-password",
  "health",
  "help",
  "pricing",
  "privacy",
  "public",
  "reset-password",
  "static",
  "support",
  "terms",
  "widget",
  "www",
]);

export type SlugValidationResult =
  | { ok: true; slug: string }
  | { ok: false; code: "INVALID_SLUG" | "RESERVED_SLUG"; message: string };

export type GymSlugValidationFailure = Extract<SlugValidationResult, { ok: false }>;

/**
 * Validate and normalize a user-supplied workspace slug without silently rewriting invalid input.
 */
export function validateExplicitGymSlug(raw: string): SlugValidationResult {
  const normalized = raw.trim().toLowerCase();

  if (
    normalized.length < MIN_GYM_SLUG_LENGTH ||
    normalized.length > MAX_GYM_SLUG_LENGTH ||
    !GYM_SLUG_PATTERN.test(normalized)
  ) {
    return {
      ok: false,
      code: "INVALID_SLUG",
      message:
        "Slug must be 3 to 50 characters using lowercase letters, numbers, and single hyphens",
    };
  }

  if (RESERVED_GYM_SLUGS.has(normalized)) {
    return {
      ok: false,
      code: "RESERVED_SLUG",
      message: "This workspace URL slug is reserved",
    };
  }

  return { ok: true, slug: normalized };
}

/**
 * Normalize an arbitrary gym name into a clean lowercase alphanumeric-hyphen candidate.
 */
export function normalizeSlugCandidate(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Six hex characters from a cryptographically strong source when available.
 * Deliberately avoids `node:crypto` so this module stays importable from client
 * components (the signup form reuses the slug helpers).
 */
function randomSlugSuffix(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.getRandomValues === "function") {
    const bytes = new Uint8Array(3);
    cryptoApi.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  return Math.random().toString(16).slice(2, 8).padEnd(6, "0");
}

/**
 * Append a short collision-resolution suffix while respecting MAX_GYM_SLUG_LENGTH.
 */
export function appendSlugSuffix(
  base: string,
  suffix: string = randomSlugSuffix(),
): string {
  const cleanSuffix = normalizeSlugCandidate(suffix) || randomSlugSuffix();
  const maxBaseLength = Math.max(
    MIN_GYM_SLUG_LENGTH,
    MAX_GYM_SLUG_LENGTH - 1 - cleanSuffix.length,
  );
  const clippedBase = base.slice(0, maxBaseLength).replace(/-+$/g, "") || "gym";
  return `${clippedBase}-${cleanSuffix}`;
}

/**
 * Derive a valid, unreserved base slug from a normalized gym name.
 */
export function buildAutoGymSlugBase(gymName: string): string {
  let candidate = normalizeSlugCandidate(gymName)
    .slice(0, MAX_GYM_SLUG_LENGTH - 8)
    .replace(/-+$/g, "");

  if (candidate.length < MIN_GYM_SLUG_LENGTH) {
    candidate = appendSlugSuffix(candidate || "gym");
  }

  if (RESERVED_GYM_SLUGS.has(candidate)) {
    candidate = `${candidate.slice(0, MAX_GYM_SLUG_LENGTH - 4).replace(/-+$/g, "")}-gym`;
  }

  if (
    candidate.length < MIN_GYM_SLUG_LENGTH ||
    candidate.length > MAX_GYM_SLUG_LENGTH ||
    !GYM_SLUG_PATTERN.test(candidate) ||
    RESERVED_GYM_SLUGS.has(candidate)
  ) {
    return appendSlugSuffix("gym");
  }

  return candidate;
}
