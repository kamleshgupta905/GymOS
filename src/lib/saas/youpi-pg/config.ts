import dns from "node:dns/promises";
import net from "node:net";
import { readEnvVar } from "@/lib/prisma-env";
import { SaasPaymentProviderConfigError } from "../payment-provider";

const DISALLOWED_PLACEHOLDER_RE =
  /(placeholder|changeme|example|merchant_webhook_secret_for_wallet_store|your[-_]|replace[-_]?me|test-secret)/i;

const DEFAULT_WEBHOOK_MAX_SKEW_MS = 2 * 60 * 60 * 1000;
const MAX_ALLOWED_WEBHOOK_SKEW_MS = 2 * 60 * 60 * 1000;

export type YoupiPgSandboxMode = "sandbox-stub" | "sandbox-http";

export type YoupiPgSandboxConfig = {
  sandboxModeEnabled: true;
  mode: YoupiPgSandboxMode;
  baseUrl: string | null;
  allowedSandboxHosts: string[];
  allowedCheckoutOrigins: string[];
  merchantId: string;
  apiKey: string;
  webhookSecret: string;
  receivingAccountRef: string;
  allowedReturnOrigins: string[];
  webhookMaxSkewMs: number;
};

export type YoupiPgPublicStatus = {
  provider: "YOUPI_PG";
  sandboxEnabled: boolean;
  mode: YoupiPgSandboxMode | "disabled";
  receivingAccountRef: string | null;
  reason?: string;
};

export type DnsAddressRecord = {
  address: string;
  family: 4 | 6;
};

export type DnsLookupAllFn = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<DnsAddressRecord[]>;

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let val = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    val = (val << 8) | n;
  }
  return val >>> 0;
}

function isDisallowedIpv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n === null) return true;
  const a = (n >>> 24) & 0xff;
  const b = (n >>> 16) & 0xff;
  const c = (n >>> 8) & 0xff;

  if (a === 0) return true; // 0.0.0.0/8 ("this network")
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false;
}

function extractEmbeddedIpv4FromIpv6(normalizedV6: string): string | null {
  const lower = normalizedV6.toLowerCase();
  const dotted = lower.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (dotted) return dotted[1];

  const hexMapped = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16);
    const lo = parseInt(hexMapped[2], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return null;
}

export function isPublicRoutableIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  const version = net.isIP(ip);
  if (version === 4) {
    return !isDisallowedIpv4(ip);
  }
  if (version === 6) {
    const embeddedV4 = extractEmbeddedIpv4FromIpv6(ip);
    if (embeddedV4) {
      return !isDisallowedIpv4(embeddedV4);
    }
    if (ip === "::" || ip === "::1" || /^0*:0*:0*:0*:0*:0*:0*:[01]$/.test(ip)) {
      return false;
    }
    const firstHextetMatch = /^([0-9a-f]{1,4}):/.exec(ip);
    if (!firstHextetMatch) return false;
    const firstHextet = parseInt(firstHextetMatch[1], 16);
    if ((firstHextet & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
    if ((firstHextet & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
    if ((firstHextet & 0xff00) === 0xff00) return false; // ff00::/8 multicast
    if (ip.startsWith("2001:db8:")) return false; // documentation prefix
    if (ip.startsWith("64:ff9b:")) return false; // NAT64 local/well-known
    return true;
  }
  return false;
}

function isDisallowedHostnameLabel(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !lower ||
    lower === "localhost" ||
    lower === "localhost.localdomain" ||
    lower === "ip6-localhost" ||
    lower === "ip6-loopback" ||
    lower === "metadata.google.internal" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".arpa")
  ) {
    return true;
  }
  if (net.isIP(lower) !== 0) {
    return true;
  }
  // Reject integer/hex/octal single-label host encodings like 0x7f000001 or 2130706433
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(lower)) {
    return true;
  }
  return false;
}

export function parseAllowedSandboxHosts(rawHosts: string): string[] {
  const hosts = rawHosts
    .split(/[\s,]+/)
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  for (const h of hosts) {
    if (h.includes("*") || h.includes("/") || h.includes(":")) {
      throw new SaasPaymentProviderConfigError(
        "YOUPI_INVALID_ALLOWED_HOSTS",
        "YOUPI_PG_ALLOWED_SANDBOX_HOSTS must contain exact hostnames without wildcards, paths, or ports.",
      );
    }
    if (isDisallowedHostnameLabel(h)) {
      throw new SaasPaymentProviderConfigError(
        "YOUPI_SSRF_BLOCKED_HOST",
        `Disallowed internal/loopback/IP host in YOUPI_PG_ALLOWED_SANDBOX_HOSTS: '${h}'.`,
      );
    }
  }
  return hosts;
}

export function validateYoupiSandboxBaseUrl(
  rawUrl: string,
  allowedHosts: readonly string[],
): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_INVALID_BASE_URL",
      "YOUPI_PG_SANDBOX_BASE_URL must be a valid absolute URL",
    );
  }
  if (parsed.username || parsed.password) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_INVALID_BASE_URL",
      "YOUPI_PG_SANDBOX_BASE_URL must not contain embedded credentials",
    );
  }
  if (parsed.protocol !== "https:") {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_INSECURE_BASE_URL",
      "YOUPI_PG_SANDBOX_BASE_URL must use https://",
    );
  }
  if (parsed.search || parsed.hash || (parsed.pathname && parsed.pathname !== "/")) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_INVALID_BASE_URL",
      "YOUPI_PG_SANDBOX_BASE_URL must be a bare HTTPS origin without path, query, or fragment",
    );
  }
  const hostname = parsed.hostname.toLowerCase();
  if (isDisallowedHostnameLabel(hostname)) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_SSRF_BLOCKED_BASE_URL",
      "YOUPI_PG_SANDBOX_BASE_URL cannot target localhost, IP literals, private, or metadata hosts",
    );
  }
  if (allowedHosts.length === 0 || !allowedHosts.includes(hostname)) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_HOST_NOT_ALLOWLISTED",
      "YOUPI_PG_SANDBOX_BASE_URL hostname must be explicitly listed in YOUPI_PG_ALLOWED_SANDBOX_HOSTS",
    );
  }
  return parsed.origin;
}

export async function resolveAndValidatePinnedSandboxAddress(
  hostname: string,
  lookupImpl: DnsLookupAllFn = dns.lookup as unknown as DnsLookupAllFn,
): Promise<DnsAddressRecord> {
  if (isDisallowedHostnameLabel(hostname)) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_SSRF_BLOCKED_HOST",
      "Refusing DNS resolution for disallowed hostname",
      403,
    );
  }
  let records: DnsAddressRecord[];
  try {
    records = await lookupImpl(hostname, { all: true, verbatim: true });
  } catch (err) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_DNS_RESOLUTION_FAILED",
      `Failed to resolve sandbox provider host: ${err instanceof Error ? err.message : "unknown"}`,
      502,
    );
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_DNS_NO_RECORDS",
      "Sandbox provider hostname resolved to zero IP addresses",
      502,
    );
  }
  for (const rec of records) {
    if (!isPublicRoutableIp(rec.address)) {
      throw new SaasPaymentProviderConfigError(
        "YOUPI_SSRF_BLOCKED_RESOLVED_IP",
        `Sandbox provider hostname resolved to non-public IP address '${rec.address}'`,
        403,
      );
    }
  }
  return records[0];
}

export type YoupiPgEnvOverride = {
  YOUPI_PG_SANDBOX_MODE?: string;
  YOUPI_PG_LIVE_MODE?: string;
  YOUPI_PG_MODE?: string;
  YOUPI_PG_SANDBOX_BASE_URL?: string;
  YOUPI_PG_ALLOWED_SANDBOX_HOSTS?: string;
  YOUPI_PG_ALLOWED_CHECKOUT_ORIGINS?: string;
  YOUPI_PG_SANDBOX_MERCHANT_ID?: string;
  YOUPI_PG_SANDBOX_API_KEY?: string;
  YOUPI_PG_SANDBOX_WEBHOOK_SECRET?: string;
  YOUPI_PG_RECEIVING_ACCOUNT_REF?: string;
  YOUPI_PG_ALLOWED_RETURN_ORIGINS?: string;
  YOUPI_PG_WEBHOOK_MAX_SKEW_MS?: string;
  NODE_ENV?: string;
};

function readConfigField(
  name: keyof YoupiPgEnvOverride,
  override?: YoupiPgEnvOverride,
): string {
  if (override && override[name] !== undefined) {
    return String(override[name] ?? "").trim();
  }
  return (readEnvVar(name) ?? "").trim();
}

export function assertYoupiPgSandboxConfig(
  override?: YoupiPgEnvOverride,
): YoupiPgSandboxConfig {
  const liveFlag = readConfigField("YOUPI_PG_LIVE_MODE", override);
  if (liveFlag && liveFlag.toLowerCase() !== "false") {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_LIVE_MODE_PROHIBITED",
      "Live YouPI-PG payments are strictly prohibited in this phase; sandbox mode only.",
      403,
    );
  }

  const sandboxModeRaw = readConfigField("YOUPI_PG_SANDBOX_MODE", override);
  if (sandboxModeRaw !== "true") {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_SANDBOX_DISABLED",
      "YouPI-PG sandbox integration is disabled (YOUPI_PG_SANDBOX_MODE must equal 'true').",
      503,
    );
  }

  const merchantId = readConfigField("YOUPI_PG_SANDBOX_MERCHANT_ID", override);
  const apiKey = readConfigField("YOUPI_PG_SANDBOX_API_KEY", override);
  const webhookSecret = readConfigField("YOUPI_PG_SANDBOX_WEBHOOK_SECRET", override);

  if (!merchantId || merchantId.length < 4 || DISALLOWED_PLACEHOLDER_RE.test(merchantId)) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_MISSING_MERCHANT_ID",
      "YOUPI_PG_SANDBOX_MERCHANT_ID is missing or uses a disallowed placeholder.",
      503,
    );
  }
  if (!apiKey || apiKey.length < 16 || DISALLOWED_PLACEHOLDER_RE.test(apiKey)) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_MISSING_API_KEY",
      "YOUPI_PG_SANDBOX_API_KEY is missing, too short, or uses a placeholder.",
      503,
    );
  }
  if (
    !webhookSecret ||
    webhookSecret.length < 32 ||
    DISALLOWED_PLACEHOLDER_RE.test(webhookSecret)
  ) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_MISSING_WEBHOOK_SECRET",
      "YOUPI_PG_SANDBOX_WEBHOOK_SECRET must be at least 32 characters and non-placeholder.",
      503,
    );
  }
  if (apiKey === webhookSecret) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_SHARED_CREDENTIAL_FORBIDDEN",
      "YOUPI_PG_SANDBOX_API_KEY and YOUPI_PG_SANDBOX_WEBHOOK_SECRET must be distinct secrets.",
      503,
    );
  }

  const rawBaseUrl = readConfigField("YOUPI_PG_SANDBOX_BASE_URL", override);
  const requestedMode = readConfigField("YOUPI_PG_MODE", override);
  const allowedSandboxHosts = parseAllowedSandboxHosts(
    readConfigField("YOUPI_PG_ALLOWED_SANDBOX_HOSTS", override),
  );
  const allowedCheckoutOrigins = readConfigField(
    "YOUPI_PG_ALLOWED_CHECKOUT_ORIGINS",
    override,
  )
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  let mode: YoupiPgSandboxMode;
  let baseUrl: string | null = null;

  if (requestedMode === "sandbox-http" || (!requestedMode && rawBaseUrl)) {
    if (!rawBaseUrl) {
      throw new SaasPaymentProviderConfigError(
        "YOUPI_MISSING_BASE_URL",
        "YOUPI_PG_SANDBOX_BASE_URL is required when YOUPI_PG_MODE=sandbox-http.",
        503,
      );
    }
    baseUrl = validateYoupiSandboxBaseUrl(rawBaseUrl, allowedSandboxHosts);
    if (allowedCheckoutOrigins.length === 0) {
      allowedCheckoutOrigins.push(baseUrl);
    }
    mode = "sandbox-http";
  } else if (!requestedMode || requestedMode === "sandbox-stub") {
    mode = "sandbox-stub";
  } else {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_INVALID_MODE",
      "YOUPI_PG_MODE must be 'sandbox-stub' or 'sandbox-http'.",
      503,
    );
  }

  const rawSkew = readConfigField("YOUPI_PG_WEBHOOK_MAX_SKEW_MS", override);
  let webhookMaxSkewMs = DEFAULT_WEBHOOK_MAX_SKEW_MS;
  if (rawSkew) {
    const parsedSkew = Number(rawSkew);
    if (
      !Number.isFinite(parsedSkew) ||
      parsedSkew < 10_000 ||
      parsedSkew > MAX_ALLOWED_WEBHOOK_SKEW_MS
    ) {
      throw new SaasPaymentProviderConfigError(
        "YOUPI_INVALID_WEBHOOK_SKEW",
        "YOUPI_PG_WEBHOOK_MAX_SKEW_MS must be between 10000 and 7200000 ms.",
        503,
      );
    }
    webhookMaxSkewMs = Math.trunc(parsedSkew);
  }

  const receivingAccountRef =
    readConfigField("YOUPI_PG_RECEIVING_ACCOUNT_REF", override) ||
    "SANDBOX-RECEIVING-ACCOUNT-UNEXPOSED";

  const allowedReturnOrigins = readConfigField(
    "YOUPI_PG_ALLOWED_RETURN_ORIGINS",
    override,
  )
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    sandboxModeEnabled: true,
    mode,
    baseUrl,
    allowedSandboxHosts,
    allowedCheckoutOrigins,
    merchantId,
    apiKey,
    webhookSecret,
    receivingAccountRef: receivingAccountRef.slice(0, 64),
    allowedReturnOrigins,
    webhookMaxSkewMs,
  };
}

export type YoupiPgLiveEnvOverride = {
  YOUPI_PG_LIVE_ENABLED?: string;
  YOUPI_PG_LIVE_BASE_URL?: string;
  YOUPI_PG_LIVE_ALLOWED_HOSTS?: string;
  YOUPI_PG_LIVE_ALLOWED_CHECKOUT_ORIGINS?: string;
  YOUPI_PG_LIVE_MERCHANT_ID?: string;
  YOUPI_PG_LIVE_API_KEY?: string;
  YOUPI_PG_LIVE_WEBHOOK_SECRET?: string;
  YOUPI_PG_RECEIVING_ACCOUNT_REF?: string;
  SAAS_UPI_VPA?: string;
  YOUPI_PG_LIVE_ALLOWED_RETURN_ORIGINS?: string;
  YOUPI_PG_WEBHOOK_MAX_SKEW_MS?: string;
};

export type YoupiPgLiveConfig = {
  liveEnabled: true;
  baseUrl: string;
  allowedHosts: string[];
  allowedCheckoutOrigins: string[];
  merchantId: string;
  apiKey: string;
  webhookSecret: string;
  receivingAccountRef: string;
  allowedReturnOrigins: string[];
  webhookMaxSkewMs: number;
};

export type YoupiPgLivePublicStatus = {
  provider: "YOUPI_PG";
  liveEnabled: boolean;
  mode: "live-http" | "disabled";
  receivingAccountRef: string | null;
  reason?: string;
};

function readLiveConfigField(
  name: keyof YoupiPgLiveEnvOverride,
  override?: YoupiPgLiveEnvOverride,
): string {
  if (override !== undefined) {
    return String(override[name] ?? "").trim();
  }
  return (readEnvVar(name) ?? "").trim();
}

export function assertYoupiPgLiveConfig(
  override?: YoupiPgLiveEnvOverride,
): YoupiPgLiveConfig {
  const liveEnabledRaw = readLiveConfigField("YOUPI_PG_LIVE_ENABLED", override);
  if (liveEnabledRaw !== "true") {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_LIVE_DISABLED",
      "Live YouPI-PG checkout is not configured yet (set YOUPI_PG_LIVE_ENABLED='true' with your YouPI-PG server URL and merchant credentials).",
      503,
    );
  }

  const merchantId = readLiveConfigField("YOUPI_PG_LIVE_MERCHANT_ID", override);
  const apiKey = readLiveConfigField("YOUPI_PG_LIVE_API_KEY", override);
  const webhookSecret = readLiveConfigField("YOUPI_PG_LIVE_WEBHOOK_SECRET", override);

  if (!merchantId || merchantId.length < 4 || DISALLOWED_PLACEHOLDER_RE.test(merchantId)) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_LIVE_MISSING_MERCHANT_ID",
      "YOUPI_PG_LIVE_MERCHANT_ID is missing or uses a disallowed placeholder.",
      503,
    );
  }
  if (!apiKey || apiKey.length < 16 || DISALLOWED_PLACEHOLDER_RE.test(apiKey)) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_LIVE_MISSING_API_KEY",
      "YOUPI_PG_LIVE_API_KEY is missing, too short, or uses a placeholder.",
      503,
    );
  }
  if (
    !webhookSecret ||
    webhookSecret.length < 32 ||
    DISALLOWED_PLACEHOLDER_RE.test(webhookSecret)
  ) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_LIVE_MISSING_WEBHOOK_SECRET",
      "YOUPI_PG_LIVE_WEBHOOK_SECRET must be at least 32 characters and non-placeholder.",
      503,
    );
  }
  if (apiKey === webhookSecret) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_SHARED_CREDENTIAL_FORBIDDEN",
      "YOUPI_PG_LIVE_API_KEY and YOUPI_PG_LIVE_WEBHOOK_SECRET must be distinct secrets.",
      503,
    );
  }

  const rawBaseUrl = readLiveConfigField("YOUPI_PG_LIVE_BASE_URL", override);
  if (!rawBaseUrl) {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_LIVE_MISSING_BASE_URL",
      "YOUPI_PG_LIVE_BASE_URL is required for live YouPI-PG checkout.",
      503,
    );
  }

  let parsedHost = "";
  try {
    parsedHost = new URL(rawBaseUrl.trim()).hostname.toLowerCase();
  } catch {
    throw new SaasPaymentProviderConfigError(
      "YOUPI_INVALID_BASE_URL",
      "YOUPI_PG_LIVE_BASE_URL must be a valid absolute URL",
    );
  }

  const rawAllowedHosts = readLiveConfigField("YOUPI_PG_LIVE_ALLOWED_HOSTS", override);
  const allowedHosts = rawAllowedHosts
    ? parseAllowedSandboxHosts(rawAllowedHosts)
    : isDisallowedHostnameLabel(parsedHost)
      ? []
      : [parsedHost];
  const baseUrl = validateYoupiSandboxBaseUrl(rawBaseUrl, allowedHosts);

  const allowedCheckoutOrigins = readLiveConfigField(
    "YOUPI_PG_LIVE_ALLOWED_CHECKOUT_ORIGINS",
    override,
  )
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowedCheckoutOrigins.length === 0) {
    allowedCheckoutOrigins.push(baseUrl);
  }

  const rawSkew = readLiveConfigField("YOUPI_PG_WEBHOOK_MAX_SKEW_MS", override);
  let webhookMaxSkewMs = DEFAULT_WEBHOOK_MAX_SKEW_MS;
  if (rawSkew) {
    const parsedSkew = Number(rawSkew);
    if (
      !Number.isFinite(parsedSkew) ||
      parsedSkew < 10_000 ||
      parsedSkew > MAX_ALLOWED_WEBHOOK_SKEW_MS
    ) {
      throw new SaasPaymentProviderConfigError(
        "YOUPI_INVALID_WEBHOOK_SKEW",
        "YOUPI_PG_WEBHOOK_MAX_SKEW_MS must be between 10000 and 7200000 ms.",
        503,
      );
    }
    webhookMaxSkewMs = Math.trunc(parsedSkew);
  }

  const receivingAccountRef =
    readLiveConfigField("YOUPI_PG_RECEIVING_ACCOUNT_REF", override) ||
    readLiveConfigField("SAAS_UPI_VPA", override) ||
    "LIVE-UPI-GATEWAY";

  const allowedReturnOrigins = readLiveConfigField(
    "YOUPI_PG_LIVE_ALLOWED_RETURN_ORIGINS",
    override,
  )
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (override === undefined && allowedReturnOrigins.length === 0) {
    for (const candidate of [
      readEnvVar("NEXTAUTH_URL"),
      process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : undefined,
      process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    ]) {
      if (!candidate) continue;
      try {
        const parsedOrigin = new URL(candidate.trim());
        if (
          parsedOrigin.protocol === "https:" &&
          !isDisallowedHostnameLabel(parsedOrigin.hostname) &&
          !allowedReturnOrigins.includes(parsedOrigin.origin)
        ) {
          allowedReturnOrigins.push(parsedOrigin.origin);
        }
      } catch {
        // Ignore malformed optional runtime origin candidates
      }
    }
  }

  return {
    liveEnabled: true,
    baseUrl,
    allowedHosts,
    allowedCheckoutOrigins,
    merchantId,
    apiKey,
    webhookSecret,
    receivingAccountRef: receivingAccountRef.slice(0, 64),
    allowedReturnOrigins,
    webhookMaxSkewMs,
  };
}

export function getYoupiPgPublicLiveStatus(
  override?: YoupiPgLiveEnvOverride,
): YoupiPgLivePublicStatus {
  try {
    const cfg = assertYoupiPgLiveConfig(override);
    return {
      provider: "YOUPI_PG",
      liveEnabled: true,
      mode: "live-http",
      receivingAccountRef: cfg.receivingAccountRef,
    };
  } catch (err) {
    return {
      provider: "YOUPI_PG",
      liveEnabled: false,
      mode: "disabled",
      receivingAccountRef: null,
      reason:
        err instanceof Error
          ? err.message
          : "Live YouPI-PG integration is not configured.",
    };
  }
}

export function getYoupiPgPublicSandboxStatus(
  override?: YoupiPgEnvOverride,
): YoupiPgPublicStatus {
  try {
    const cfg = assertYoupiPgSandboxConfig(override);
    return {
      provider: "YOUPI_PG",
      sandboxEnabled: true,
      mode: cfg.mode,
      receivingAccountRef: cfg.receivingAccountRef,
    };
  } catch (err) {
    return {
      provider: "YOUPI_PG",
      sandboxEnabled: false,
      mode: "disabled",
      receivingAccountRef: null,
      reason:
        err instanceof Error
          ? err.message
          : "YouPI-PG sandbox integration is not configured.",
    };
  }
}
