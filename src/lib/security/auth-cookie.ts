import { readEnvVar } from "@/lib/prisma-env";

export type RequestCookieContext = {
  headers: Pick<Headers, "get">;
  nextUrl?: { protocol?: string };
  url?: string;
};

/**
 * Resolves whether Auth.js uses `__Secure-authjs.session-token` (`true`) or
 * `authjs.session-token` (`false`) consistently across Edge middleware and API cookie emitters.
 */
export function shouldUseSecureAuthCookie(request: RequestCookieContext): boolean {
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();

  if (forwardedProto === "https") return true;
  if (forwardedProto === "http") return false;

  if (request.nextUrl?.protocol === "https:") return true;
  if (request.nextUrl?.protocol === "http:") return false;

  if (request.url) {
    try {
      const parsed = new URL(request.url);
      if (parsed.protocol === "https:") return true;
      if (parsed.protocol === "http:") return false;
    } catch {
      // Fall back to configured NEXTAUTH_URL
    }
  }

  const nextAuthUrl = readEnvVar("NEXTAUTH_URL")?.trim().toLowerCase();
  if (nextAuthUrl?.startsWith("https://")) return true;
  if (nextAuthUrl?.startsWith("http://")) return false;

  return process.env.NODE_ENV === "production";
}

export function resolveAuthSessionCookieName(useSecureCookies: boolean): string {
  return useSecureCookies
    ? "__Secure-authjs.session-token"
    : "authjs.session-token";
}
