import { encryptToken, decryptToken } from "../crypto";
import { MetaCloudProvider, clickToChat } from "../provider";
import { isAllowedPushEndpoint } from "@/domains/member-auth/push-endpoint";
describe("WhatsApp provider boundary", () => {
  beforeEach(() => {
    process.env.WHATSAPP_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString(
      "base64",
    );
    process.env.META_GRAPH_API_VERSION = "v23.0";
  });
  afterEach(() => jest.restoreAllMocks());
  test("encrypts tokens with authenticated randomized ciphertext", () => {
    const encrypted = encryptToken("secret-token");
    expect(encrypted).not.toContain("secret-token");
    expect(encryptToken("secret-token")).not.toBe(encrypted);
    expect(decryptToken(encrypted)).toBe("secret-token");
    process.env.WHATSAPP_ENCRYPTION_KEY = Buffer.alloc(32, 2).toString(
      "base64",
    );
    expect(() => decryptToken(encrypted)).toThrow();
  });
  test("Click-to-Chat only constructs a reviewed manual URL", () => {
    expect(clickToChat("+91 99999 99999", "Welcome & hello")).toBe(
      "https://wa.me/919999999999?text=Welcome%20%26%20hello",
    );
    expect(() => clickToChat("bad", "hello")).toThrow();
  });
  const input = {
    phoneNumberId: "123456",
    token: "private",
    to: "919999999999",
    templateName: "renewal",
    languageCode: "en",
    parameters: ["Member"],
  };
  test("submits only an approved-template payload and never claims delivery", async () => {
    const mock = jest
      .spyOn(global, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ messages: [{ id: "provider-id" }] }), {
          status: 200,
        }),
      );
    expect(await new MetaCloudProvider().send(input)).toEqual({
      status: "SUBMITTED",
      messageId: "provider-id",
    });
    expect(JSON.parse(String(mock.mock.calls[0][1]?.body)).type).toBe(
      "template",
    );
  });
  test("network uncertainty is not automatically retried", async () => {
    const mock = jest
      .spyOn(global, "fetch")
      .mockRejectedValue(new Error("timeout"));
    expect(await new MetaCloudProvider().send(input)).toMatchObject({
      status: "UNKNOWN",
      pause: true,
    });
    expect(mock).toHaveBeenCalledTimes(1);
  });
  test.each([429, 401, 403, 500])(
    "pauses on provider restriction or uncertainty (%s)",
    async (status) => {
      jest
        .spyOn(global, "fetch")
        .mockResolvedValue(new Response("{}", { status }));
      expect(await new MetaCloudProvider().send(input)).toMatchObject({
        pause: true,
      });
    },
  );
  test.each([
    "http://127.0.0.1/",
    "https://169.254.169.254/",
    "https://fcm.googleapis.com.evil.test/send",
    "https://fcm.googleapis.com:8443/send",
    "https://user:password@fcm.googleapis.com/send",
  ])("rejects unsafe push endpoint %s", (endpoint) =>
    expect(isAllowedPushEndpoint(endpoint)).toBe(false),
  );
  test("allows known TLS push gateway", () =>
    expect(
      isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/device-token"),
    ).toBe(true));
});
