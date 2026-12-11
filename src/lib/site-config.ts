/**
 * Central branding for GymOS (derived from Fitness360 under Apache-2.0).
 * Modified for GymOS Phase 1 rebrand & path-based SaaS architecture.
 */
export const APP_NAME = (process.env.NEXT_PUBLIC_APP_NAME || "GymOS").trim();

/** Short descriptor shown beside the app name in chrome. */
export const APP_TAGLINE = "Smart Gym Management & UPI Billing";

/** One-line product description for metadata/manifest. */
export const APP_DESCRIPTION =
  "GymOS gym management platform for members, plans, GST billing, QR attendance, WhatsApp reminders, and analytics";

/** Full title used in <title> and the PWA manifest. */
export const APP_TITLE = `${APP_NAME} — ${APP_TAGLINE}`;

/** Canonical social share description (used in Open Graph / WhatsApp / Twitter cards). */
export const APP_SHARE_DESCRIPTION =
  "Manage gym members, QR check-ins, GST invoices, WhatsApp renewal alerts & instant UPI payments. Start your 48-hour free trial today.";

export const OG_IMAGE_PATH = "/og-gymos-v3.jpg";

/** Resolve metadataBase URL safely for Open Graph & WhatsApp link previews. */
export function getMetadataBaseUrl(): URL {
  const candidates = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXTAUTH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    "https://gymos-roan.vercel.app",
  ];

  for (const raw of candidates) {
    if (!raw) continue;
    const normalized = raw.trim().replace(/\/+$/, "");
    if (!normalized) continue;
    try {
      const parsed = new URL(normalized);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed;
      }
    } catch {
      continue;
    }
  }

  return new URL("https://gymos-roan.vercel.app");
}

export function buildOgImageMetadata(altText = `${APP_NAME} — ${APP_TAGLINE}`) {
  const base = getMetadataBaseUrl().toString().replace(/\/+$/, "");
  const absoluteUrl = `${base}${OG_IMAGE_PATH}`;
  return {
    url: absoluteUrl,
    secureUrl: absoluteUrl,
    width: 1200,
    height: 630,
    type: "image/jpeg",
    alt: altText,
  };
}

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

export const SUPPORT_EMAIL = "kamleshg9569@gmail.com";
export const SUPPORT_WHATSAPP_NUMBER = "919315515700";
export const SUPPORT_WHATSAPP_URL = `https://wa.me/${SUPPORT_WHATSAPP_NUMBER}`;
