import {
  getYoupiPaymentAvailability,
  YoupiPgLiveProvider,
} from "../youpi-pg/provider";
const env = {
  YOUPI_PG_LIVE_ENABLED: "true",
  YOUPI_PG_LIVE_BASE_URL: "https://pay.example.com",
  YOUPI_PG_LIVE_ALLOWED_HOSTS: "pay.example.com",
  YOUPI_PG_LIVE_MERCHANT_ID: "merchant-availability",
  YOUPI_PG_LIVE_API_KEY: "availability-test-api-key-123456789",
  YOUPI_PG_LIVE_WEBHOOK_SECRET: "availability-test-webhook-secret-1234567890",
};
const dns = async () => [{ address: "93.184.216.34", family: 4 as const }];
describe("live bank verification readiness", () => {
  it.each([
    [{ smsHealthy: false, gmailHealthy: true }, false],
    [{ smsHealthy: true, gmailHealthy: false }, true],
    [{ smsHealthy: true, isFalseNarrative: true }, false],
  ])(
    "uses real SMS readiness, not Gmail or a simulated green status: %j",
    async (health, available) => {
      const result = await getYoupiPaymentAvailability({
        envOverride: env,
        dnsLookupImpl: dns,
        transport: async () => ({
          status: 200,
          rawText: JSON.stringify(health),
        }),
      });
      expect(result.available).toBe(available);
      expect(result.state).toBe(available ? "READY" : "VERIFICATION_OFFLINE");
    },
  );
  it("performs only a pinned read and never sends payment credentials", async () => {
    const transport = jest.fn(async () => ({
      status: 200,
      rawText: '{"smsHealthy":true}',
    }));
    await getYoupiPaymentAvailability({
      envOverride: env,
      dnsLookupImpl: dns,
      transport,
    });
    expect(transport).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        headers: { Accept: "application/json" },
        endpointUrl:
          "https://pay.example.com/api/v1/checkout/server-health?merchantId=merchant-availability",
        pinnedAddress: { address: "93.184.216.34", family: 4 },
      }),
    );
    expect(JSON.stringify(transport.mock.calls)).not.toContain(
      env.YOUPI_PG_LIVE_API_KEY,
    );
  });
  it.each(["broken", '{"smsHealthy":"true"}', "{}"])(
    "fails closed on malformed readiness: %s",
    async (rawText) => {
      expect(
        (
          await getYoupiPaymentAvailability({
            envOverride: env,
            dnsLookupImpl: dns,
            transport: async () => ({ status: 200, rawText }),
          })
        ).state,
      ).toBe("UNREACHABLE");
    },
  );
  it("does not treat a timeout or missing configuration as ready", async () => {
    expect(
      (
        await getYoupiPaymentAvailability({
          envOverride: env,
          dnsLookupImpl: dns,
          transport: async () => {
            throw Error("timeout");
          },
        })
      ).available,
    ).toBe(false);
    expect(
      (
        await getYoupiPaymentAvailability({
          envOverride: { ...env, YOUPI_PG_LIVE_ENABLED: "false" },
        })
      ).state,
    ).toBe("NOT_CONFIGURED");
  });
  it("blocks resolved private addresses before issuing a request", async () => {
    const transport = jest.fn(async () => ({
      status: 200,
      rawText: '{"smsHealthy":true}',
    }));
    expect(
      (
        await getYoupiPaymentAvailability({
          envOverride: env,
          dnsLookupImpl: async () => [{ address: "127.0.0.1", family: 4 }],
          transport,
        })
      ).available,
    ).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });
  it("returns an actionable retryable error for the real observer-offline 503", async () => {
    const provider = new YoupiPgLiveProvider({
      envOverride: env,
      dnsLookupImpl: dns,
      transport: async () => ({
        status: 503,
        rawText:
          '{"code":"OBSERVERS_UNHEALTHY","error":"private upstream details"}',
      }),
    });
    await expect(
      provider.createLiveOrder({
        orderId: "diagnostic-order",
        planName: "Starter Monthly",
        amountInr: 999,
        amountPaise: 99900,
        currency: "INR",
        accountId: "account",
        planSlug: "starter-monthly",
        idempotencyKey: "diagnostic-only",
        returnUrl: null,
      }),
    ).rejects.toMatchObject({
      code: "PAYMENT_VERIFICATION_OFFLINE",
      statusCode: 503,
      message: expect.stringContaining(
        "bank payment verification is disconnected",
      ),
    });
  });
});
