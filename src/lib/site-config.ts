/**
 * Central branding for GymOS (derived from Fitness360 under Apache-2.0).
 * Modified for GymOS Phase 1 rebrand & path-based SaaS architecture.
 */
export const APP_NAME = (process.env.NEXT_PUBLIC_APP_NAME || "GymOS").trim();

/** Short descriptor shown beside the app name in chrome. */
export const APP_TAGLINE = "Multi-Tenant Gym SaaS";

/** One-line product description for metadata/manifest. */
export const APP_DESCRIPTION =
  "GymOS multi-tenant gym management platform for members, plans, billing, QR attendance, and analytics";

/** Full title used in <title> and the PWA manifest. */
export const APP_TITLE = `${APP_NAME} - ${APP_TAGLINE}`;

/**
 * Primary SaaS site base URL.
 */
export const MARKETING_SITE_URL = (
  process.env.NEXT_PUBLIC_MARKETING_SITE_URL || "https://gymos.in"
)
  .trim()
  .replace(/\/$/, "");

/** Short label for links, e.g. gymos.in */
export const MARKETING_SITE_LABEL = (() => {
  try {
    return new URL(MARKETING_SITE_URL).hostname.replace(/^www\./, "");
  } catch {
    return "gymos.in";
  }
})();

export function marketingPath(path: string): string {
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${MARKETING_SITE_URL}${p}`;
}
