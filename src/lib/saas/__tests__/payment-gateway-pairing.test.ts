import { NextRequest, NextResponse } from "next/server";
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => null) }));
jest.mock("@/lib/saas/super-admin-auth", () => ({
  requireSuperAdminApi: jest.fn(),
}));
jest.mock("@/lib/saas/youpi-pg/provider", () => ({
  getYoupiAndroidPairing: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: { auditLog: { create: jest.fn(async () => ({})) } },
}));
jest.mock("@/lib/middleware/rate-limit", () => ({
  withRateLimit: jest.fn(() => null),
}));
import { requireSuperAdminApi } from "../super-admin-auth";
import { getYoupiAndroidPairing } from "../youpi-pg/provider";
import { prisma } from "@/lib/prisma";
import { POST } from "@/app/api/platform/payment-gateway/pairing/route";
const guard = jest.mocked(requireSuperAdminApi);
const pairing = jest.mocked(getYoupiAndroidPairing);
function request(
  acknowledgeBankNotifications = true,
  origin = "https://gymos.example",
) {
  return new NextRequest(
    "https://gymos.example/api/platform/payment-gateway/pairing",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ acknowledgeBankNotifications }),
    },
  );
}
beforeEach(() => {
  jest.clearAllMocks();
  guard.mockResolvedValue({
    userId: "platform-owner",
    name: "Owner",
    email: null,
  });
});
it("denies ordinary gym owners before retrieving phone enrollment material", async () => {
  guard.mockResolvedValue(
    NextResponse.json(
      { error: "Super Admin access required" },
      { status: 403 },
    ),
  );
  expect((await POST(request())).status).toBe(403);
  expect(pairing).not.toHaveBeenCalled();
});
it("requires acknowledgement and a same-origin request", async () => {
  expect((await POST(request(false))).status).toBe(400);
  expect((await POST(request(true, "https://untrusted.example"))).status).toBe(
    403,
  );
  expect(pairing).not.toHaveBeenCalled();
});
it("returns only a private QR view, with no raw enrollment or admin token in responses or audit logs", async () => {
  pairing.mockResolvedValue({
    payload: "synthetic-private-phone-enrollment-material",
    expiresAt: Date.now() + 600000,
    downloadUrl:
      "https://pay.example.com/api/v1/admin/sms-gateway/download-apk",
  });
  const response = await POST(request());
  const body = await response.text();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(JSON.parse(body).qrImage).toMatch(/^data:image\/png;base64,/);
  expect(body).not.toContain("synthetic-private-phone-enrollment-material");
  expect(
    JSON.stringify(jest.mocked(prisma.auditLog.create).mock.calls),
  ).not.toContain("synthetic-private-phone-enrollment-material");
});
