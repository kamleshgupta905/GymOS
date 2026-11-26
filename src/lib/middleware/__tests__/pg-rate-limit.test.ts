import { checkPostgresRateLimit, cleanupExpiredRateLimits } from "../pg-rate-limit";

type MockBucket = {
  count: number;
  windowExpiresAt: Date;
};

const mockBuckets = new Map<string, MockBucket>();
let forceDbFailure = false;
let simulatedNow = Date.now();

jest.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: jest.fn(async (query: { values?: unknown[] }) => {
      if (forceDbFailure) {
        throw new Error('relation "RateLimitBucket" does not exist');
      }
      const key = String(query?.values?.[0] ?? "");
      const windowMs = Number(query?.values?.[1] ?? 60000);
      const existing = mockBuckets.get(key);

      if (!existing || existing.windowExpiresAt.getTime() <= simulatedNow) {
        const next = {
          count: 1,
          windowExpiresAt: new Date(simulatedNow + windowMs),
        };
        mockBuckets.set(key, next);
        return [{ count: next.count, windowExpiresAt: next.windowExpiresAt }];
      }

      existing.count += 1;
      return [{ count: existing.count, windowExpiresAt: existing.windowExpiresAt }];
    }),
    $executeRaw: jest.fn(async () => {
      if (forceDbFailure) {
        throw new Error("DB unavailable");
      }
      let deleted = 0;
      for (const [key, bucket] of mockBuckets.entries()) {
        if (bucket.windowExpiresAt.getTime() <= simulatedNow) {
          mockBuckets.delete(key);
          deleted += 1;
        }
      }
      return deleted;
    }),
  },
}));

describe("pg-rate-limit (PostgreSQL atomic rate limiter)", () => {
  beforeEach(() => {
    mockBuckets.clear();
    forceDbFailure = false;
    simulatedNow = Date.now();
  });

  it("enforces strict limit accurately under 25 concurrent requests", async () => {
    const requests = Array.from({ length: 25 }, () =>
      checkPostgresRateLimit("203.0.113.10", "/api/auth/signup", "strict"),
    );
    const results = await Promise.all(requests);

    const allowed = results.filter((r) => r.ok);
    const blocked = results.filter((r) => !r.ok);

    expect(allowed).toHaveLength(10);
    expect(blocked).toHaveLength(15);
    expect(results.every((r) => r.source === "postgres")).toBe(true);
  });

  it("resets counter when the rate-limit window expires", async () => {
    for (let i = 0; i < 10; i++) {
      const r = await checkPostgresRateLimit("203.0.113.11", "/api/auth/login", "strict");
      expect(r.ok).toBe(true);
    }
    const blocked = await checkPostgresRateLimit("203.0.113.11", "/api/auth/login", "strict");
    expect(blocked.ok).toBe(false);

    // Advance clock past 60s window
    simulatedNow += 61_000;
    const afterReset = await checkPostgresRateLimit("203.0.113.11", "/api/auth/login", "strict");
    expect(afterReset.ok).toBe(true);
    expect(afterReset.remaining).toBe(9);
  });

  it("cleans up only expired buckets and preserves active buckets", async () => {
    await checkPostgresRateLimit("198.51.100.1", "/api/auth/signup", "strict");
    simulatedNow += 61_000;
    await checkPostgresRateLimit("198.51.100.2", "/api/auth/signup", "strict");

    expect(mockBuckets.size).toBe(2);
    const cleanup = await cleanupExpiredRateLimits();
    expect(cleanup).toEqual({ ok: true, deletedCount: 1 });
    expect(mockBuckets.size).toBe(1);
    expect(mockBuckets.has("strict:198.51.100.2:/api/auth/signup")).toBe(true);
  });

  it("fails safely to in-memory limiter when PostgreSQL is unavailable", async () => {
    forceDbFailure = true;

    for (let i = 0; i < 10; i++) {
      const res = await checkPostgresRateLimit("192.0.2.55", "/api/auth/demo", "strict");
      expect(res.ok).toBe(true);
      expect(res.source).toBe("fallback");
    }

    const eleventh = await checkPostgresRateLimit("192.0.2.55", "/api/auth/demo", "strict");
    expect(eleventh.ok).toBe(false);
    expect(eleventh.source).toBe("fallback");

    const cleanup = await cleanupExpiredRateLimits();
    expect(cleanup).toEqual({ ok: false, deletedCount: 0 });
  });
});
