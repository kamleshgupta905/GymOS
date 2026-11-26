import { verifyTurnstileToken } from "@/lib/security/turnstile";
import { validateServerEnv } from "@/lib/security/env";

const mockLoggerWarn = jest.fn();
const mockLoggerError = jest.fn();

const durableBuckets = new Map<string, { count: number; expiresAtMs: number }>();
let forceReplayDbFailure = false;

jest.mock("@/lib/logger", () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: (...args: unknown[]) => mockLoggerWarn(...args),
    error: (...args: unknown[]) => mockLoggerError(...args),
    debug: jest.fn(),
  }),
}));

jest.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: jest.fn(async (query: { values?: unknown[] }) => {
      if (forceReplayDbFailure) {
        throw new Error("ECONNREFUSED: PostgreSQL unavailable");
      }
      const key = String(query?.values?.[0] ?? "");
      const now = Date.now();
      const existing = durableBuckets.get(key);
      if (!existing || existing.expiresAtMs <= now) {
        durableBuckets.set(key, { count: 1, expiresAtMs: now + 600_000 });
        return [{ count: 1 }];
      }
      existing.count += 1;
      return [{ count: existing.count }];
    }),
  },
}));

describe("Cloudflare Turnstile verification security", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    durableBuckets.clear();
    forceReplayDbFailure = false;
    process.env = { ...originalEnv };
    process.env.TURNSTILE_SECRET_KEY = "turnstile-unit-secret-key-do-not-log";
    delete process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY;
    delete process.env.NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("accepts a valid token with matching hostname and action", async () => {
    const fetchMock = jest.fn(async () =>
      new Response(
        JSON.stringify({
          success: true,
          hostname: "app.gymos.in",
          action: "signup",
          challenge_ts: "2026-11-26T00:00:00Z",
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const res = await verifyTurnstileToken({
      token: "valid-token-123",
      remoteIp: "203.0.113.10",
      expectedHostname: ["app.gymos.in", "gymos.in"],
      expectedAction: "signup",
      fetchImpl: fetchMock,
    });

    expect(res).toEqual({
      ok: true,
      code: "OK",
      hostname: "app.gymos.in",
      action: "signup",
      challengeTs: "2026-11-26T00:00:00Z",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects missing or blank token without hitting Siteverify", async () => {
    const fetchMock = jest.fn() as unknown as typeof fetch;
    const res = await verifyTurnstileToken({
      token: "   ",
      fetchImpl: fetchMock,
    });

    expect(res).toEqual({ ok: false, code: "MISSING_TOKEN" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails closed when server secret is missing and never reads NEXT_PUBLIC_* site key", async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    delete process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY;
    process.env.NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY = "public-site-key-only";

    const fetchMock = jest.fn() as unknown as typeof fetch;
    const res = await verifyTurnstileToken({
      token: "valid-token",
      fetchImpl: fetchMock,
    });

    expect(res).toEqual({ ok: false, code: "MISSING_SECRET" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails closed when durable replay storage is unavailable (never silently falls back to memory)", async () => {
    forceReplayDbFailure = true;
    const fetchMock = jest.fn(async () =>
      new Response(
        JSON.stringify({
          success: true,
          hostname: "app.gymos.in",
          action: "signup",
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const res = await verifyTurnstileToken({
      token: "db-outage-token",
      expectedHostname: "app.gymos.in",
      expectedAction: "signup",
      fetchImpl: fetchMock,
    });

    expect(res).toEqual({ ok: false, code: "REPLAY_STORE_UNAVAILABLE" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("blocks concurrent reuse of the exact same token atomically", async () => {
    const fetchMock = jest.fn(async () =>
      new Response(
        JSON.stringify({
          success: true,
          hostname: "gymos.in",
          action: "signup",
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const [first, second] = await Promise.all([
      verifyTurnstileToken({
        token: "concurrent-same-token",
        expectedHostname: "gymos.in",
        expectedAction: "signup",
        fetchImpl: fetchMock,
      }),
      verifyTurnstileToken({
        token: "concurrent-same-token",
        expectedHostname: "gymos.in",
        expectedAction: "signup",
        fetchImpl: fetchMock,
      }),
    ]);

    const outcomes = [first, second];
    expect(outcomes.filter((r) => r.ok)).toHaveLength(1);
    expect(outcomes.filter((r) => !r.ok && r.code === "REPLAYED_TOKEN")).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("blocks token replay across two independent server module instances via shared PostgreSQL bucket", async () => {
    const fetchMock = jest.fn(async () =>
      new Response(
        JSON.stringify({
          success: true,
          hostname: "app.gymos.in",
          action: "signup",
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    await jest.isolateModulesAsync(async () => {
      const { verifyTurnstileToken: instanceOneVerify } = await import(
        "@/lib/security/turnstile"
      );
      const res1 = await instanceOneVerify({
        token: "cross-instance-token",
        expectedHostname: "app.gymos.in",
        expectedAction: "signup",
        fetchImpl: fetchMock,
      });
      expect(res1.ok).toBe(true);
    });

    await jest.isolateModulesAsync(async () => {
      const { verifyTurnstileToken: instanceTwoVerify } = await import(
        "@/lib/security/turnstile"
      );
      const res2 = await instanceTwoVerify({
        token: "cross-instance-token",
        expectedHostname: "app.gymos.in",
        expectedAction: "signup",
        fetchImpl: fetchMock,
      });
      expect(res2).toEqual({ ok: false, code: "REPLAYED_TOKEN" });
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects failed Siteverify responses and never logs secret or raw token", async () => {
    const rawSecret = "super-secret-turnstile-value";
    const rawToken = "secret-raw-challenge-token";
    process.env.TURNSTILE_SECRET_KEY = rawSecret;

    const fetchMock = jest.fn(async () =>
      new Response(
        JSON.stringify({
          success: false,
          "error-codes": ["invalid-input-response"],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const res = await verifyTurnstileToken({
      token: rawToken,
      fetchImpl: fetchMock,
    });

    expect(res.ok).toBe(false);
    expect(res.code).toBe("VERIFICATION_FAILED");
    expect(res.errorCodes).toEqual(["invalid-input-response"]);

    const logged = JSON.stringify([mockLoggerWarn.mock.calls, mockLoggerError.mock.calls]);
    expect(logged).not.toContain(rawSecret);
    expect(logged).not.toContain(rawToken);
  });

  it("rejects hostname mismatch and action mismatch", async () => {
    const fetchMock = jest.fn(async () =>
      new Response(
        JSON.stringify({
          success: true,
          hostname: "evil.attacker.example",
          action: "signup",
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const wrongHost = await verifyTurnstileToken({
      token: "token-host-check",
      expectedHostname: "app.gymos.in",
      expectedAction: "signup",
      fetchImpl: fetchMock,
    });
    expect(wrongHost.ok).toBe(false);
    expect(wrongHost.code).toBe("HOSTNAME_MISMATCH");

    const fetchActionMock = jest.fn(async () =>
      new Response(
        JSON.stringify({
          success: true,
          hostname: "app.gymos.in",
          action: "contact-form",
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const wrongAction = await verifyTurnstileToken({
      token: "token-action-check",
      expectedHostname: "app.gymos.in",
      expectedAction: "signup",
      fetchImpl: fetchActionMock,
    });
    expect(wrongAction.ok).toBe(false);
    expect(wrongAction.code).toBe("ACTION_MISMATCH");
  });

  it("fails closed on network failure, timeout, upstream 5xx, and malformed Siteverify response", async () => {
    const timeoutFetch = jest.fn((_url, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const abortErr = new Error("Aborted");
          abortErr.name = "AbortError";
          reject(abortErr);
        });
      });
    }) as unknown as typeof fetch;

    const timeoutRes = await verifyTurnstileToken({
      token: "token-timeout",
      timeoutMs: 10,
      fetchImpl: timeoutFetch,
    });
    expect(timeoutRes).toEqual({ ok: false, code: "TIMEOUT" });

    const networkRejectFetch = jest.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const networkErrRes = await verifyTurnstileToken({
      token: "token-net-err",
      fetchImpl: networkRejectFetch,
    });
    expect(networkErrRes).toEqual({ ok: false, code: "UPSTREAM_ERROR" });

    const error500Fetch = jest.fn(async () => new Response("oops", { status: 502 })) as unknown as typeof fetch;
    const httpErrRes = await verifyTurnstileToken({
      token: "token-502",
      fetchImpl: error500Fetch,
    });
    expect(httpErrRes).toEqual({ ok: false, code: "UPSTREAM_ERROR" });

    const badJsonFetch = jest.fn(async () => new Response("{bad json", { status: 200 })) as unknown as typeof fetch;
    const badJsonRes = await verifyTurnstileToken({
      token: "token-bad-json",
      fetchImpl: badJsonFetch,
    });
    expect(badJsonRes).toEqual({ ok: false, code: "UPSTREAM_ERROR" });

    const nonObjectJsonFetch = jest.fn(async () => new Response("null", { status: 200 })) as unknown as typeof fetch;
    const nullJsonRes = await verifyTurnstileToken({
      token: "token-null-json",
      fetchImpl: nonObjectJsonFetch,
    });
    expect(nullJsonRes).toEqual({ ok: false, code: "UPSTREAM_ERROR" });
  });

  it("validateServerEnv requires TURNSTILE_SECRET_KEY in production when public signup is enabled", () => {
    const mutableEnv = process.env as Record<string, string | undefined>;
    mutableEnv.NODE_ENV = "production";
    mutableEnv.DATABASE_URL = "postgresql://u:p@db.example.com:5432/gymos";
    mutableEnv.NEXTAUTH_SECRET = "very-strong-nextauth-secret-32-chars!!";
    mutableEnv.NEXTAUTH_URL = "https://app.gymos.in";
    mutableEnv.CRON_SECRET = "very-strong-cron-secret-32-chars!!";
    mutableEnv.ENABLE_PUBLIC_SIGNUP = "true";
    mutableEnv.ENABLE_PUBLIC_DEMO = "false";
    mutableEnv.ALLOW_DEMO_ACCOUNT_AUTO_LINK = "false";
    delete mutableEnv.TURNSTILE_SECRET_KEY;
    delete mutableEnv.CLOUDFLARE_TURNSTILE_SECRET_KEY;

    const missing = validateServerEnv();
    expect(missing.ok).toBe(false);
    expect(missing.errors.some((e) => e.includes("TURNSTILE_SECRET_KEY"))).toBe(true);

    mutableEnv.TURNSTILE_SECRET_KEY = "prod-turnstile-secret-value";
    const configured = validateServerEnv();
    expect(configured.ok).toBe(true);
  });
});
