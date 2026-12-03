import { EventEmitter } from "node:events";
import https from "node:https";
import { defaultPinnedHttpsRequest } from "../youpi-pg/provider";

afterEach(() => jest.restoreAllMocks());
function respondWith(bytes: number) {
  jest.spyOn(https, "request").mockImplementation(((
    _options: unknown,
    callback: (response: unknown) => void,
  ) => {
    const request = new EventEmitter() as EventEmitter & {
      end: () => void;
      destroy: (error: Error) => void;
    };
    let stopped = false;
    request.destroy = (error) => {
      stopped = true;
      request.emit("error", error);
    };
    request.end = () =>
      queueMicrotask(() => {
        const response = Object.assign(new EventEmitter(), {
          statusCode: 200,
          resume: () => {},
        });
        callback(response);
        response.emit("data", Buffer.alloc(bytes, 32));
        if (!stopped) response.emit("end");
      });
    return request;
  }) as typeof https.request);
}
const input = {
  method: "GET" as const,
  endpointUrl: "https://pay.example.com/api/v1/admin/sms-gateway/pair-qr",
  pinnedAddress: { address: "93.184.216.34", family: 4 as const },
  headers: {},
  timeoutMs: 1000,
};
it("accepts the observed 543727-byte pairing response with the explicit 1 MiB limit", async () => {
  respondWith(543727);
  expect(
    (
      await defaultPinnedHttpsRequest({
        ...input,
        maxResponseBytes: 1024 * 1024,
      })
    ).rawText.length,
  ).toBe(543727);
});
it("keeps ordinary provider responses capped at 64 KiB", async () => {
  respondWith(65537);
  await expect(defaultPinnedHttpsRequest(input)).rejects.toMatchObject({
    code: "PROVIDER_RESPONSE_TOO_LARGE",
  });
});
it("still bounds pairing responses at 1 MiB", async () => {
  respondWith(1024 * 1024 + 1);
  await expect(
    defaultPinnedHttpsRequest({ ...input, maxResponseBytes: 1024 * 1024 }),
  ).rejects.toMatchObject({ code: "PROVIDER_RESPONSE_TOO_LARGE" });
});
